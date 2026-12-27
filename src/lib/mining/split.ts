import "server-only";
import { db } from "@/lib/db";
import { fetchWorkerStats, poolFamily, type WorkerStat } from "./pool-stats";
import { computeShares, keyParts, liveExtra, periodWeight, splitSats, workerKey, type Owner, type ShareRow } from "./split-math";

const HOUR_MS = 3600000;

/** Workers that point at a reward address but must not count in the split. Exact worker names. */
const EXCLUDED_WORKERS = ["Eva"];
/** Prisma filter that leaves their samples out of every read. */
const COUNTED = { NOT: EXCLUDED_WORKERS.map((w) => ({ key: { endsWith: `:${w}` } })) };
/** The pool's workers without the excluded ones. */
const countedStats = async (pool: string, address: string) => (await fetchWorkerStats(pool, address)).filter((w) => !EXCLUDED_WORKERS.includes(w.name));

/**
 * Splitting a block reward between the people who own the miners.
 *
 *  - every hour the cron saves, for each worker, its 1-hour average hashrate (MiningWork);
 *  - a worker's contribution is the sum of its samples since its reward address's current period began (the first sample, or the moment
 *    the last period was closed, see closePeriod: a new person joining starts everybody from zero);
 *  - each worker has owners with percentages (MiningOwner), e.g. 50 / 50 or 70 / 30;
 *  - a person's share = the sum over workers of (worker contribution x that person's percent),
 *    divided by the contribution of all the workers on the reward address.
 *
 * Example: one Bitaxe of 1.8 TH/s owned 100% by A, plus an Avalon of 3.6 TH/s owned 50/50 by A and B:
 * A = 1.8 + 1.8 = 3.6, B = 1.8, total 5.4 -> A 66.7%, B 33.3%.
 */

/** Keeps each miner's highest share ever: writes only when the pool shows a higher one than stored. */
async function saveBests(userId: string, address: string, stats: WorkerStat[], stored: Map<string, number>): Promise<void> {
    for (const w of stats) {
        const key = `${address}:${w.name}`;
        if (!(w.best > (stored.get(key) ?? 0))) continue;
        stored.set(key, w.best);
        await db.miningBest
            .upsert({ where: { userId_key: { userId, key } }, create: { userId, key, best: w.best }, update: { best: w.best, at: new Date() } })
            .catch((e) => console.warn("[mining-best] not saved", (e as Error).message));
    }
}
const loadBests = async (where: { userId?: string }) => new Map((await db.miningBest.findMany({ where })).map((b) => [`${b.userId}|${b.key}`, b.best]));
const ownBests = (all: Map<string, number>, userId: string) => new Map([...all].filter(([k]) => k.startsWith(`${userId}|`)).map(([k, v]) => [k.slice(userId.length + 1), v]));

/**
 * Saves the current hourly sample of every worker of every tracked miner. Workers already sampled this hour are left alone, a miner
 * whose pool could not be read is tried again on the next trigger. Costs no extra database wake-up: it runs inside the hourly cron.
 */
export async function recordWork(): Promise<{ miners: number; samples: number; failed: number }> {
    const hour = new Date(Math.floor(Date.now() / 3600000) * 3600000);
    const [miners, have] = await Promise.all([
        db.miningMiner.findMany({ select: { userId: true, address: true, pool: true } }),
        db.miningWork.findMany({ where: { hour }, select: { userId: true, key: true } }),
    ]);
    // by pool family: a miner moved between two servers of one pool within the hour is the same work, so it is not sampled twice
    const id = (userId: string, pool: string, address: string) => `${userId}|${poolFamily(pool)}:${address}`;
    const done = new Set(have.map((h) => id(h.userId, keyParts(h.key).pool, keyParts(h.key).address)));
    const bests = await loadBests({});
    let samples = 0;
    let failed = 0;
    let looked = 0;
    for (const m of miners) {
        if (done.has(id(m.userId, m.pool, m.address))) continue;
        looked++;
        try {
            const stats = await countedStats(m.pool, m.address);
            await saveBests(m.userId, m.address, stats, ownBests(bests, m.userId));
            const data = stats.filter((w) => w.ghs1h > 0).map((w) => ({ userId: m.userId, key: workerKey(m.pool, m.address, w.name), hour, ghs: w.ghs1h }));
            if (data.length > 0) {
                const r = await db.miningWork.createMany({ data, skipDuplicates: true });
                samples += r.count;
                done.add(id(m.userId, m.pool, m.address));
            }
        } catch (err) {
            failed++;
            console.warn("[mining-work] could not read", m.pool, m.address.slice(0, 10), (err as Error).message);
        }
    }
    return { miners: looked, samples, failed };
}

export interface WorkerView {
    key: string;
    pool: string;
    name: string;
    work: number;
    /** Latest hourly sample in TH/s (0 when the worker was not seen in the last 4 hours). */
    ths: number;
    owners: Owner[];
    /** Highest share difficulty this miner has ever reached, on any pool (0 when not known yet). */
    best: number;
}
export interface PersonRow extends ShareRow {
    /** The person's hashrate now in TH/s: the latest sample of each miner times the person's percent of it. */
    ths: number;
}
export interface AddressView {
    address: string;
    workers: WorkerView[];
    rows: PersonRow[];
    total: number;
    /** Hashrate of all the workers on the address now, TH/s. */
    ths: number;
    /** When the current period began (ISO), or null when it began with the first sample. */
    periodStart: string | null;
}

const LIVE_TTL_MS = 40_000;
const liveCache = new Map<string, { t: number; stats: Promise<WorkerStat[]> }>();
/** The pool's current figures for one address, reused for 40 s so an open page does not hammer the pool. */
function liveStats(pool: string, address: string): Promise<WorkerStat[]> {
    const k = `${pool}:${address}`;
    const hit = liveCache.get(k);
    if (hit && Date.now() - hit.t < LIVE_TTL_MS) return hit.stats;
    const stats = countedStats(pool, address);
    liveCache.set(k, { t: Date.now(), stats });
    stats.catch(() => liveCache.delete(k));
    return stats;
}

/** A block one of the user's miners has found (saved by the hourly check). */
export interface FoundBlock {
    txid: string;
    height: number | null;
    rewardSats: number | null;
    /** Milliseconds since 1970. */
    blockTime: number | null;
}

export interface SplitView {
    addresses: AddressView[];
    found: FoundBlock[];
    /** True when the numbers include the pools' current hashrate (otherwise only the hourly samples). */
    live: boolean;
    asOf: string;
}

/**
 * Work and owners of every address of the user, with the split "if a block were found now".
 * With `live`, the hashrate is read from the pools right now and the work gets the part of the hour not yet saved,
 * so the percentages move with what the miners produce. A pool that cannot be read falls back to the saved samples.
 */
export async function getSplitView(userId: string, opts: { live?: boolean } = {}): Promise<SplitView> {
    const now = Date.now();
    const [sums, ownerRows, miners, recent, closed] = await Promise.all([
        db.miningWork.groupBy({ by: ["key"], where: { ...COUNTED, userId }, _sum: { ghs: true }, _max: { at: true } }),
        db.miningOwner.findMany({ where: { userId } }),
        db.miningMiner.findMany({ where: { userId }, select: { address: true, pool: true } }),
        db.miningWork.findMany({ where: { ...COUNTED, userId, hour: { gte: new Date(now - 4 * 3600000) } }, orderBy: { hour: "desc" }, select: { key: true, ghs: true } }),
        db.miningPeriod.groupBy({ by: ["address"], where: { userId }, _max: { endedAt: true } }),
    ]);
    const work: Record<string, number> = {};
    const lastAt: Record<string, number> = {};
    for (const s of sums) {
        work[s.key] = (s._sum.ghs ?? 0) / 1000;
        lastAt[s.key] = s._max.at?.getTime() ?? 0;
    }
    // an address whose period was closed counts only the work since then
    const starts = new Map<string, Date>();
    for (const p of closed) if (p._max.endedAt) starts.set(p.address, p._max.endedAt);
    await applyPeriods(userId, starts, work, lastAt);
    const rate: Record<string, number> = {}; // TH/s: the newest sample of each worker (rows come newest first) ...
    // (a miner moved to another pool keeps its past work under the old key, but produces nothing there now)
    const tracked = new Set(miners.map((m) => `${m.pool}:${m.address}`));
    for (const r of recent) {
        const p = keyParts(r.key);
        if (!(r.key in rate) && tracked.has(`${p.pool}:${p.address}`)) rate[r.key] = r.ghs / 1000;
    }

    const bests = ownBests(await loadBests({ userId }), userId);

    let live = false;
    if (opts.live) {
        // ... or what the pools report right now
        const results = await Promise.allSettled(miners.map(async (m) => ({ m, stats: await liveStats(m.pool, m.address) })));
        for (const res of results) {
            if (res.status !== "fulfilled") continue;
            live = true;
            const { m, stats } = res.value;
            await saveBests(userId, m.address, stats, bests);
            const seen = new Set<string>();
            for (const w of stats) {
                const key = workerKey(m.pool, m.address, w.name);
                seen.add(key);
                rate[key] = w.ghsNow / 1000;
                work[key] ??= 0; // a worker the pool already shows appears at once, before its first hourly sample
            }
            for (const key of Object.keys(rate)) if (key.startsWith(`${m.pool}:${m.address}:`) && !seen.has(key)) rate[key] = 0; // no longer listed by the pool
        }
        for (const key of Object.keys(work)) work[key] += liveExtra(rate[key] ?? 0, lastAt[key] ?? 0, now);
    }

    const owners: Record<string, Owner[]> = {};
    for (const o of ownerRows) (owners[o.key] ??= []).push({ person: o.person, percent: o.percent });

    const addresses = new Set<string>(miners.map((m) => m.address));
    for (const k of [...Object.keys(work), ...Object.keys(owners)]) addresses.add(keyParts(k).address);

    const out: AddressView[] = [];
    for (const address of addresses) {
        const keys = [...new Set([...Object.keys(work), ...Object.keys(owners)])].filter((k) => keyParts(k).address === address);
        const w: Record<string, number> = {};
        for (const k of keys) w[k] = work[k] ?? 0;
        const { rows, total } = computeShares(w, owners);
        const r: Record<string, number> = {};
        for (const k of keys) r[k] = rate[k] ?? 0;
        const nowByPerson = new Map(computeShares(r, owners).rows.map((x) => [x.person, x.work]));
        out.push({
            address,
            workers: keys
                .map((key) => ({ key, pool: keyParts(key).pool, name: keyParts(key).worker, work: work[key] ?? 0, ths: r[key], owners: owners[key] ?? [], best: bests.get(`${address}:${keyParts(key).worker}`) ?? 0 }))
                .sort((a, b) => b.work - a.work),
            rows: rows.map((x) => ({ ...x, ths: nowByPerson.get(x.person) ?? 0 })),
            total,
            ths: Object.values(r).reduce((a, b) => a + b, 0),
            periodStart: starts.get(address)?.toISOString() ?? null,
        });
    }
    const rows = await db.miningBlockFound.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, select: { txid: true, height: true, rewardSats: true, blockTime: true } });
    const found = rows.map((r) => ({ ...r, blockTime: r.blockTime?.getTime() ?? null }));
    return { addresses: out.sort((a, b) => b.total - a.total), found, live, asOf: new Date(now).toISOString() };
}

/**
 * For every address with a closed period, replaces the work of its workers by the work since the period began. A sample is the average of the
 * hour before it, so the first one after the start counts only the part of its hour that lies after it (periodWeight); the part before was
 * already in the old period. A worker with no sample since then starts at zero and its live time starts from the period start.
 */
async function applyPeriods(userId: string, starts: Map<string, Date>, work: Record<string, number>, lastAt: Record<string, number>): Promise<void> {
    await Promise.all(
        [...starts].map(async ([address, start]) => {
            const marker = `:${address}:`;
            const t0 = start.getTime();
            const edge = new Date(t0 + HOUR_MS);
            const [bulk, boundary] = await Promise.all([
                db.miningWork.groupBy({ by: ["key"], where: { ...COUNTED, userId, key: { contains: marker }, at: { gte: edge } }, _sum: { ghs: true }, _max: { at: true } }),
                db.miningWork.findMany({ where: { ...COUNTED, userId, key: { contains: marker }, at: { gt: start, lt: edge } }, select: { key: true, ghs: true, at: true } }),
            ]);
            for (const key of Object.keys(work)) {
                if (!key.includes(marker)) continue;
                work[key] = 0;
                lastAt[key] = t0;
            }
            for (const b of bulk) {
                work[b.key] = (work[b.key] ?? 0) + (b._sum.ghs ?? 0) / 1000;
                lastAt[b.key] = Math.max(lastAt[b.key] ?? 0, b._max.at?.getTime() ?? 0);
            }
            for (const r of boundary) {
                work[r.key] = (work[r.key] ?? 0) + (r.ghs / 1000) * periodWeight(r.at.getTime(), t0);
                lastAt[r.key] = Math.max(lastAt[r.key] ?? 0, r.at.getTime());
            }
        })
    );
}

export interface PeriodRow {
    id: string;
    address: string;
    startedAt: string;
    endedAt: string;
    reason: string;
    rows: { person: string; work: number; sharePct: number }[];
    total: number;
}

/**
 * Closes the current period of one reward address: saves what each person had (work and percentage, as the page shows them right now) and
 * starts everybody from zero. Nothing is saved when no work has been done yet. A second call within 5 seconds is ignored (a double click).
 */
export async function closePeriod(userId: string, address: string, reason: "new-person" | "manual", trigger: string | null): Promise<{ closed: boolean }> {
    const recent = await db.miningPeriod.findFirst({ where: { userId, address, createdAt: { gt: new Date(Date.now() - 5000) } }, select: { id: true } });
    if (recent) return { closed: false };
    const full = await getSplitView(userId, { live: true });
    const view = full.addresses.find((a) => a.address === address);
    if (!view || !(view.total > 0)) return { closed: false };
    const endedAt = new Date(full.asOf); // the very instant the figures were computed for: the next period starts exactly here
    let startedAt: Date;
    if (view.periodStart) startedAt = new Date(view.periodStart);
    else {
        const first = await db.miningWork.aggregate({ where: { ...COUNTED, userId, key: { contains: `:${address}:` } }, _min: { at: true } });
        startedAt = first._min.at ? new Date(first._min.at.getTime() - HOUR_MS) : endedAt; // the first sample is the average of the hour before it
    }
    const rows = view.rows.map((r) => ({ person: r.person, work: Math.round(r.work * 1000) / 1000, sharePct: Math.round(r.sharePct * 100) / 100 }));
    await db.miningPeriod.create({ data: { userId, address, startedAt, endedAt, reason, trigger, data: { rows, total: Math.round(view.total * 1000) / 1000 } } });
    return { closed: true };
}

/** The closed periods, newest first. Read when the page opens and after a period is closed, not on every refresh. */
export async function getPeriods(userId: string, limit = 60): Promise<PeriodRow[]> {
    const list = await db.miningPeriod.findMany({ where: { userId }, orderBy: { endedAt: "desc" }, take: Math.min(200, Math.max(1, limit)) });
    return list.map((p) => {
        const d = (p.data ?? {}) as { rows?: PeriodRow["rows"]; total?: number };
        return { id: p.id, address: p.address, startedAt: p.startedAt.toISOString(), endedAt: p.endedAt.toISOString(), reason: p.reason, rows: Array.isArray(d.rows) ? d.rows : [], total: Number(d.total) || 0 };
    });
}

/** Freezes the split of a block that was just recorded, so later changes of owners or work do not alter it. */
export async function freezeSplit(userId: string, address: string, blockFoundId: string, rewardSats: number | null): Promise<void> {
    const view = (await getSplitView(userId)).addresses.find((a) => a.address === address);
    if (!view || view.total <= 0) return;
    const sats = rewardSats !== null ? splitSats(view.rows, rewardSats) : null;
    const rows = view.rows.map((r, i) => ({ ...r, sats: sats ? sats[i] : null }));
    try {
        await db.miningSplit.create({ data: { userId, address, blockFoundId, rewardSats, data: { rows, total: view.total } } });
    } catch {
        // already frozen for this block
    }
}

/**
 * The hourly samples of one worker for the last `days` days, as [hour (ms), TH/s] pairs, oldest first. Read only when somebody opens a
 * miner on the page, so the database is not woken for it otherwise. Up to 30 days x 24 hours = 720 rows.
 */
export async function getWorkerHistory(userId: string, key: string, days = 30): Promise<[number, number][]> {
    const d = Math.min(120, Math.max(1, Math.floor(days) || 30));
    const since = new Date(Math.floor(Date.now() / 3600000) * 3600000 - d * 86400000);
    const rows = await db.miningWork.findMany({
        where: { ...COUNTED, userId, key, hour: { gte: since } },
        orderBy: { hour: "asc" },
        select: { hour: true, ghs: true },
    });
    return rows.map((r) => [r.hour.getTime(), r.ghs / 1000]);
}

export interface AddressHistory {
    address: string;
    /** First hour of the arrays (ms). Every array has one value per hour from here to the current hour. */
    t0: number;
    persons: string[];
    /** Hashrate of each person in TH/s for each hour (the owners as they are now, applied to the past too). */
    ths: Record<string, number[]>;
    /** Each person's share of all the work done up to and including each hour, in percent. */
    share: Record<string, number[]>;
}

/**
 * Hour by hour history of every reward address for the last `days` days (at most 84): what each person produced and the share of the work
 * each one had at that hour. Work from before the window is added up in one grouped query, so the shares are cumulative since the first
 * sample, as on the page. Read once when the page opens, not on every refresh.
 */
export async function getAddressHistory(userId: string, days = 84): Promise<AddressHistory[]> {
    const d = Math.min(84, Math.max(1, Math.floor(days) || 84));
    const nowH = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
    const n = d * 24;
    const start = nowH - (n - 1) * HOUR_MS;
    const [rows, before, ownerRows] = await Promise.all([
        db.miningWork.findMany({ where: { ...COUNTED, userId, hour: { gte: new Date(start) } }, select: { key: true, hour: true, ghs: true } }),
        db.miningWork.groupBy({ by: ["key"], where: { ...COUNTED, userId, hour: { lt: new Date(start) } }, _sum: { ghs: true } }),
        db.miningOwner.findMany({ where: { userId } }),
    ]);
    // the current hour only counts once somebody has been sampled in it: before that it is "not taken yet", not zero hashrate
    const nEff = rows.some((r) => r.hour.getTime() >= nowH) ? n : n - 1;
    const owners: Record<string, Owner[]> = {};
    for (const o of ownerRows) (owners[o.key] ??= []).push({ person: o.person, percent: o.percent });
    /** How a worker's work is split between people: its owners by percent, or everything to "Unassigned". */
    const parts = (key: string): { person: string; f: number }[] => {
        const list = owners[key] ?? [];
        const sum = list.reduce((a, o) => a + o.percent, 0);
        return list.length && sum > 0 ? list.map((o) => ({ person: o.person, f: o.percent / sum })) : [{ person: "Unassigned", f: 1 }];
    };

    const addresses = new Set<string>();
    for (const r of rows) addresses.add(keyParts(r.key).address);
    for (const b of before) addresses.add(keyParts(b.key).address);
    const out: AddressHistory[] = [];
    for (const address of addresses) {
        const ths: Record<string, number[]> = {};
        const base: Record<string, number> = {}; // work from before the window, per person
        const arr = (p: string) => (ths[p] ??= new Array<number>(n).fill(0));
        for (const b of before) {
            if (keyParts(b.key).address !== address) continue;
            for (const x of parts(b.key)) base[x.person] = (base[x.person] ?? 0) + ((b._sum.ghs ?? 0) / 1000) * x.f;
        }
        for (const p of Object.keys(base)) arr(p);
        for (const r of rows) {
            if (keyParts(r.key).address !== address) continue;
            const i = Math.round((r.hour.getTime() - start) / HOUR_MS);
            if (i < 0 || i >= n) continue;
            for (const x of parts(r.key)) arr(x.person)[i] += (r.ghs / 1000) * x.f;
        }
        const persons = Object.keys(ths);
        if (!persons.length) continue;
        // skip the empty hours before the first sample
        const baseTotal = Object.values(base).reduce((a, b) => a + b, 0);
        let from = 0;
        if (baseTotal <= 0) while (from < nEff && persons.every((p) => ths[p][from] === 0)) from++;
        if (from >= nEff) continue;
        const cum: Record<string, number> = Object.fromEntries(persons.map((p) => [p, base[p] ?? 0]));
        const outThs: Record<string, number[]> = Object.fromEntries(persons.map((p) => [p, [] as number[]]));
        const outShare: Record<string, number[]> = Object.fromEntries(persons.map((p) => [p, [] as number[]]));
        for (let i = from; i < nEff; i++) {
            let tot = 0;
            for (const p of persons) {
                cum[p] += ths[p][i];
                tot += cum[p];
            }
            for (const p of persons) {
                outThs[p].push(Math.round(ths[p][i] * 1000) / 1000);
                outShare[p].push(tot > 0 ? Math.round((cum[p] / tot) * 10000) / 100 : 0);
            }
        }
        out.push({ address, t0: start + from * HOUR_MS, persons, ths: outThs, share: outShare });
    }
    return out;
}
