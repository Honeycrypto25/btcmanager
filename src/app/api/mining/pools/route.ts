export const runtime = "nodejs";
export const maxDuration = 30;
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordPoolPings } from "@/lib/mining/pool-ping";

type SessionUser = { id?: string; isAdmin?: boolean };

const WINDOW_DAYS = 30;
const RECENT_DAYS = 7;
const MIN_OK = 2; // successful checks needed before a pool is ranked
const MIN_RATE = 0.8; // and the share of checks that must have answered

async function currentUser(): Promise<SessionUser | null> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    return user?.id ? user : null;
}

/**
 * GET: latency of every pool over the last 30 days (stratum round trip: mining.subscribe and its reply, measured hourly by
 * the Solana cron), ranked by median. { pools: [{ host, port, n, ok, med, avg, best, med7, medPrev, last, lastAt, rank, daily, day }], lastAt, region }
 */
export async function GET() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const since = new Date(Date.now() - WINDOW_DAYS * 86400000);
    const recent = new Date(Date.now() - RECENT_DAYS * 86400000);

    const sum = await db.$queryRaw<
        { host: string; port: number; n: number; ok: number; med: number | null; avg: number | null; best: number | null; med7: number | null; medPrev: number | null; lastAt: Date }[]
    >`
        SELECT "host", "port", count(*)::int AS n, count("ms")::int AS ok,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY "ms") AS med,
               avg("ms")::float8 AS avg, min("ms")::int AS best,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY "ms") FILTER (WHERE "t" >= ${recent}) AS med7,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY "ms") FILTER (WHERE "t" < ${recent}) AS "medPrev",
               max("t") AS "lastAt"
        FROM "MiningPoolPing"
        WHERE "t" >= ${since} AND "via" = 'stratum'
        GROUP BY "host", "port"`;
    const daily = await db.$queryRaw<{ host: string; port: number; d: Date; med: number }[]>`
        SELECT "host", "port", date_trunc('day', "t") AS d, percentile_cont(0.5) WITHIN GROUP (ORDER BY "ms") AS med
        FROM "MiningPoolPing"
        WHERE "t" >= ${since} AND "via" = 'stratum' AND "ms" IS NOT NULL
        GROUP BY "host", "port", d
        ORDER BY d ASC`;
    const last = await db.$queryRaw<{ host: string; port: number; t: Date; ms: number | null }[]>`
        SELECT DISTINCT ON ("host", "port") "host", "port", "t", "ms"
        FROM "MiningPoolPing"
        WHERE "via" = 'stratum'
        ORDER BY "host", "port", "t" DESC`;

    // every check of the last 24 hours, for the small latency chart on the miner cards
    const day = await db.miningPoolPing.findMany({
        where: { via: "stratum", t: { gte: new Date(Date.now() - 86400000) } },
        orderBy: { t: "asc" },
        select: { host: true, port: true, t: true, ms: true },
    });

    const checks = new Map<string, [number, number | null][]>();
    for (const r of day) {
        const k = `${r.host}:${r.port}`;
        (checks.get(k) ?? checks.set(k, []).get(k)!).push([r.t.getTime(), r.ms]);
    }
    const dayMap = new Map<string, [number, number][]>();
    for (const r of daily) {
        const k = `${r.host}:${r.port}`;
        (dayMap.get(k) ?? dayMap.set(k, []).get(k)!).push([new Date(r.d).getTime(), Math.round(r.med * 10) / 10]);
    }
    const lastMap = new Map(last.map((r) => [`${r.host}:${r.port}`, r]));

    const pools = sum.map((r) => {
        const k = `${r.host}:${r.port}`;
        const l = lastMap.get(k);
        const eligible = r.ok >= MIN_OK && r.ok / r.n >= MIN_RATE && r.med !== null;
        return {
            host: r.host,
            port: r.port,
            n: r.n,
            ok: r.ok,
            med: r.med,
            avg: r.avg,
            best: r.best,
            med7: r.med7,
            medPrev: r.medPrev,
            last: l ? l.ms : null,
            lastAt: new Date(r.lastAt).getTime(),
            eligible,
            rank: null as number | null,
            daily: dayMap.get(k) ?? [],
            day: checks.get(k) ?? [],
        };
    });
    pools
        .filter((p) => p.eligible)
        .sort((a, b) => (a.med as number) - (b.med as number) || (a.avg ?? 0) - (b.avg ?? 0))
        .forEach((p, i) => {
            p.rank = i + 1;
        });
    pools.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.n - a.n);
    const lastAt = pools.reduce((m, p) => Math.max(m, p.lastAt), 0) || null;
    return NextResponse.json({ pools, lastAt, region: process.env.VERCEL_REGION ?? null, eligible: pools.filter((p) => p.eligible).length });
}

/** POST (admin only): measure every pool now, outside the hourly schedule. */
export async function POST() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const r = await recordPoolPings({ force: true });
    return NextResponse.json(r);
}
