import "server-only";
import { db } from "@/lib/db";
import { COUNTRIES, DEFAULT_POOLS, keyOf, measure, type Country, type HistoryPoint, type Overview, type Pool, type Samples } from "@/lib/mining/latency";

const DAY = 86_400_000;
const GAP_MS = 50 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const KEEP_DAYS = 90;
let lastTry = 0;

export async function listPools(): Promise<Pool[]> {
    const rows = await db.miningLatencyPool.findMany({ orderBy: { createdAt: "asc" }, select: { name: true, host: true, port: true } });
    return rows.length ? rows : DEFAULT_POOLS;
}

/** Replaces the whole list. The samples of a removed pool stay until they expire, so adding it back brings them back. */
export async function savePools(pools: Pool[]): Promise<void> {
    const now = Date.now();
    await db.$transaction([
        db.miningLatencyPool.deleteMany({}),
        db.miningLatencyPool.createMany({ data: pools.map((p, i) => ({ name: p.name, host: p.host, port: p.port, createdAt: new Date(now + i) })) }),
    ]);
}

export async function saveSamples(pool: { host: string; port: number }, samples: Samples, t = new Date()): Promise<void> {
    const data = COUNTRIES.filter((c) => samples[c.code].asked > 0).map((c) => ({ host: pool.host, port: pool.port, country: c.code, t, ...samples[c.code] }));
    if (data.length) await db.miningLatencySample.createMany({ data });
}

type LastRow = { host: string; port: number; country: Country; t: Date; ms: number | null; low: number | null; high: number | null; answered: number; asked: number };

export async function overview(): Promise<Overview> {
    const now = Date.now();
    const from30 = new Date(now - 30 * DAY);
    const averages = (from: Date) => db.miningLatencySample.groupBy({ by: ["host", "port", "country"], where: { t: { gte: from } }, _avg: { ms: true }, _min: { t: true }, _count: { _all: true } });
    const [pools, d7, d30, last] = await Promise.all([
        listPools(),
        averages(new Date(now - 7 * DAY)),
        averages(from30),
        db.$queryRaw<LastRow[]>`SELECT DISTINCT ON (host, port, country) host, port, country, t, ms, low, high, answered, asked
            FROM "MiningLatencySample" WHERE t >= ${from30} ORDER BY host, port, country, t DESC`,
    ]);
    const mean = (rows: typeof d7, p: Pool, c: Country) => rows.find((r) => keyOf(r) === keyOf(p) && r.country === c)?._avg.ms ?? null;
    const runs = (rows: typeof d7, p: Pool) => Math.max(0, ...rows.filter((r) => keyOf(r) === keyOf(p)).map((r) => r._count._all));
    const views = pools.map((p) => {
        const view: Overview["pools"][number] = { ...p, tests: { d7: runs(d7, p), d30: runs(d30, p) }, last: {}, avg: {} };
        for (const { code } of COUNTRIES) {
            const l = last.find((r) => keyOf(r) === keyOf(p) && r.country === code);
            if (l) view.last[code] = { t: l.t.getTime(), ms: l.ms, low: l.low, high: l.high, answered: l.answered, asked: l.asked };
            view.avg[code] = { d7: mean(d7, p, code), d30: mean(d30, p, code) };
        }
        return view;
    });
    const firsts = d30.flatMap((r) => (r._min.t ? [r._min.t.getTime()] : []));
    return { pools: views, since: firsts.length ? Math.min(...firsts) : null };
}

export async function history(pool: { host: string; port: number }, days: number): Promise<HistoryPoint[]> {
    const rows = await db.miningLatencySample.findMany({
        where: { host: pool.host, port: pool.port, t: { gte: new Date(Date.now() - days * DAY) } },
        orderBy: { t: "asc" },
        select: { t: true, country: true, ms: true },
    });
    const byTime = new Map<number, HistoryPoint>();
    for (const r of rows) {
        const t = r.t.getTime();
        const point = byTime.get(t) ?? [t, null, null];
        point[r.country === "RO" ? 1 : 2] = r.ms;
        byTime.set(t, point);
    }
    return [...byTime.values()];
}

/** Called by the hourly cron, which other triggers also run more often: each pool is tested at most about once an hour. */
export async function recordLatency(): Promise<void> {
    if (Date.now() - lastTry < RETRY_MS) return;
    const recent = await db.miningLatencySample.findMany({ where: { t: { gte: new Date(Date.now() - GAP_MS) } }, distinct: ["host", "port"], select: { host: true, port: true } });
    const fresh = new Set(recent.map(keyOf));
    const due = (await listPools()).filter((p) => !fresh.has(keyOf(p)));
    if (!due.length) return;
    lastTry = Date.now();
    const t = new Date();
    const found: { pool: Pool; samples: Samples }[] = [];
    await measure(due, (pool, r) => (r instanceof Error ? console.warn(`pool latency ${keyOf(pool)}: ${r.message}`) : found.push({ pool, samples: r })), process.env.GLOBALPING_TOKEN);
    for (const f of found) await saveSamples(f.pool, f.samples, t);
    await db.miningLatencySample.deleteMany({ where: { t: { lt: new Date(Date.now() - KEEP_DAYS * DAY) } } });
}
