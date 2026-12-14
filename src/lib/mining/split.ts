import "server-only";
import { db } from "@/lib/db";
import { fetchWorkerStats, type WorkerStat } from "./pool-stats";
import { computeShares, keyParts, liveExtra, splitSats, workerKey, type Owner, type ShareRow } from "./split-math";

/**
 * Splitting a block reward between the people who own the miners.
 *
 *  - every hour the cron saves, for each worker, its 1-hour average hashrate (MiningWork);
 *  - a worker's contribution is the sum of its samples since the first one (never reset);
 *  - each worker has owners with percentages (MiningOwner), e.g. 50 / 50 or 70 / 30;
 *  - a person's share = the sum over workers of (worker contribution x that person's percent),
 *    divided by the contribution of all the workers on the reward address.
 *
 * Example: one Bitaxe of 1.8 TH/s owned 100% by A, plus an Avalon of 3.6 TH/s owned 50/50 by A and B:
 * A = 1.8 + 1.8 = 3.6, B = 1.8, total 5.4 -> A 66.7%, B 33.3%.
 */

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
    const done = new Set(have.map((h) => `${h.userId}|${keyParts(h.key).pool}:${keyParts(h.key).address}`));
    let samples = 0;
    let failed = 0;
    let looked = 0;
    for (const m of miners) {
        if (done.has(`${m.userId}|${m.pool}:${m.address}`)) continue;
        looked++;
        try {
            const stats = await fetchWorkerStats(m.pool, m.address);
            const data = stats.filter((w) => w.ghs1h > 0).map((w) => ({ userId: m.userId, key: workerKey(m.pool, m.address, w.name), hour, ghs: w.ghs1h }));
            if (data.length > 0) {
                const r = await db.miningWork.createMany({ data, skipDuplicates: true });
                samples += r.count;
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
}

const LIVE_TTL_MS = 40_000;
const liveCache = new Map<string, { t: number; stats: Promise<WorkerStat[]> }>();
/** The pool's current figures for one address, reused for 40 s so an open page does not hammer the pool. */
function liveStats(pool: string, address: string): Promise<WorkerStat[]> {
    const k = `${pool}:${address}`;
    const hit = liveCache.get(k);
    if (hit && Date.now() - hit.t < LIVE_TTL_MS) return hit.stats;
    const stats = fetchWorkerStats(pool, address);
    liveCache.set(k, { t: Date.now(), stats });
    stats.catch(() => liveCache.delete(k));
    return stats;
}

export interface SplitView {
    addresses: AddressView[];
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
    const [sums, ownerRows, miners, recent] = await Promise.all([
        db.miningWork.groupBy({ by: ["key"], where: { userId }, _sum: { ghs: true }, _max: { at: true } }),
        db.miningOwner.findMany({ where: { userId } }),
        db.miningMiner.findMany({ where: { userId }, select: { address: true, pool: true } }),
        db.miningWork.findMany({ where: { userId, hour: { gte: new Date(now - 4 * 3600000) } }, orderBy: { hour: "desc" }, select: { key: true, ghs: true } }),
    ]);
    const work: Record<string, number> = {};
    const lastAt: Record<string, number> = {};
    for (const s of sums) {
        work[s.key] = (s._sum.ghs ?? 0) / 1000;
        lastAt[s.key] = s._max.at?.getTime() ?? 0;
    }
    const rate: Record<string, number> = {}; // TH/s: the newest sample of each worker (rows come newest first) ...
    for (const r of recent) if (!(r.key in rate)) rate[r.key] = r.ghs / 1000;

    let live = false;
    if (opts.live) {
        // ... or what the pools report right now
        const results = await Promise.allSettled(miners.map(async (m) => ({ m, stats: await liveStats(m.pool, m.address) })));
        for (const res of results) {
            if (res.status !== "fulfilled") continue;
            live = true;
            const { m, stats } = res.value;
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
                .map((key) => ({ key, pool: keyParts(key).pool, name: keyParts(key).worker, work: work[key] ?? 0, ths: r[key], owners: owners[key] ?? [] }))
                .sort((a, b) => b.work - a.work),
            rows: rows.map((x) => ({ ...x, ths: nowByPerson.get(x.person) ?? 0 })),
            total,
            ths: Object.values(r).reduce((a, b) => a + b, 0),
        });
    }
    return { addresses: out.sort((a, b) => b.total - a.total), live, asOf: new Date(now).toISOString() };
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
    const d = Math.min(30, Math.max(1, Math.floor(days) || 30));
    const since = new Date(Math.floor(Date.now() / 3600000) * 3600000 - d * 86400000);
    const rows = await db.miningWork.findMany({
        where: { userId, key, hour: { gte: since } },
        orderBy: { hour: "asc" },
        select: { hour: true, ghs: true },
    });
    return rows.map((r) => [r.hour.getTime(), r.ghs / 1000]);
}
