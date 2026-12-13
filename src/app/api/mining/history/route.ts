export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

type SessionUser = { id?: string; isAdmin?: boolean };

const KEEP_DAYS = 800; // about two years, enough for the 1-year view plus the one before
const RAW_DAYS = 3; // newer than this: every point; older: one average per hour
const HOURLY_DAYS = 30; // between RAW_DAYS and this: hourly; older: one average per 6 hours (keeps the response small)
const MAX_POINTS_PER_POST = 5000;

async function currentUser(): Promise<SessionUser | null> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    return user?.id ? user : null;
}

/** GET: { history: { [key]: [[timeMs, hashrate], ...] } } -- oldest first. */
export async function GET() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userId = user.id;
    const since = new Date(Date.now() - KEEP_DAYS * 86400000);
    const rawFrom = new Date(Date.now() - RAW_DAYS * 86400000);
    const hourlyFrom = new Date(Date.now() - HOURLY_DAYS * 86400000);

    const old = await db.$queryRaw<{ key: string; b: Date; v: number }[]>`
        SELECT "key", (timestamp 'epoch' + floor(extract(epoch FROM "t") / 21600) * interval '6 hours') AS b, AVG("v")::float8 AS v
        FROM "MiningPoint"
        WHERE "userId" = ${userId} AND "t" >= ${since} AND "t" < ${hourlyFrom}
        GROUP BY "key", b
        ORDER BY b ASC`;
    const mid = await db.$queryRaw<{ key: string; b: Date; v: number }[]>`
        SELECT "key", date_trunc('hour', "t") AS b, AVG("v")::float8 AS v
        FROM "MiningPoint"
        WHERE "userId" = ${userId} AND "t" >= ${hourlyFrom} AND "t" < ${rawFrom}
        GROUP BY "key", b
        ORDER BY b ASC`;
    const recent = await db.miningPoint.findMany({
        where: { userId, t: { gte: rawFrom } },
        orderBy: { t: "asc" },
        select: { key: true, t: true, v: true },
    });

    const history: Record<string, [number, number][]> = {};
    for (const r of old) (history[r.key] ??= []).push([new Date(r.b).getTime(), r.v]);
    for (const r of mid) (history[r.key] ??= []).push([new Date(r.b).getTime(), r.v]);
    for (const r of recent) (history[r.key] ??= []).push([r.t.getTime(), r.v]);
    return NextResponse.json({ history });
}

/** POST (admin only): { points: [{k, t, v}] } adds points; { rekey: {from, to} } moves a miner's history to its new key. */
export async function POST(req: NextRequest) {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const userId = user.id;

    let body: { points?: unknown; rekey?: { from?: unknown; to?: unknown } };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    if (body.rekey) {
        const { from, to } = body.rekey;
        if (typeof from !== "string" || typeof to !== "string" || !from || !to || from.length > 200 || to.length > 200) {
            return NextResponse.json({ error: "Invalid rekey" }, { status: 400 });
        }
        await db.miningPoint.updateMany({ where: { userId, key: from }, data: { key: to } });
        return NextResponse.json({ ok: true });
    }

    if (!Array.isArray(body.points) || body.points.length > MAX_POINTS_PER_POST) {
        return NextResponse.json({ error: "Invalid points" }, { status: 400 });
    }
    const minT = Date.now() - KEEP_DAYS * 86400000;
    const maxT = Date.now() + 3600000;
    const data: { userId: string; key: string; t: Date; v: number }[] = [];
    for (const p of body.points as { k?: unknown; t?: unknown; v?: unknown }[]) {
        const t = Number(p?.t);
        const v = Number(p?.v);
        if (typeof p?.k !== "string" || !p.k || p.k.length > 200 || !Number.isFinite(t) || !Number.isFinite(v) || t < minT || t > maxT || v < 0) continue;
        data.push({ userId, key: p.k, t: new Date(t), v });
    }

    // Skip points already stored (the page re-sends its local history once on first sync).
    if (data.length) {
        const keys = [...new Set(data.map((d) => d.key))];
        const existing = await db.miningPoint.findMany({
            where: { userId, key: { in: keys }, t: { gte: new Date(Math.min(...data.map((d) => d.t.getTime()))) } },
            select: { key: true, t: true },
        });
        const have = new Set(existing.map((e) => `${e.key}|${e.t.getTime()}`));
        const fresh = data.filter((d) => !have.has(`${d.key}|${d.t.getTime()}`));
        if (fresh.length) await db.miningPoint.createMany({ data: fresh });
    }

    // Keep the table small over the years: points older than RAW_DAYS (whole hours only) are replaced by one hourly average each.
    const cutoff = new Date(Math.floor((Date.now() - RAW_DAYS * 86400000) / 3600000) * 3600000);
    await db.$executeRaw`
        WITH gone AS (
            DELETE FROM "MiningPoint"
            WHERE "userId" = ${userId} AND "t" < ${cutoff} AND "t" <> date_trunc('hour', "t")
            RETURNING "key", date_trunc('hour', "t") AS h, "v"
        )
        INSERT INTO "MiningPoint" ("id", "userId", "key", "t", "v")
        SELECT 'c' || md5(random()::text || clock_timestamp()::text || "key" || h::text), ${userId}::text, "key", h, AVG("v")
        FROM gone
        GROUP BY "key", h`;

    await db.miningPoint.deleteMany({ where: { userId, t: { lt: new Date(minT) } } });
    return NextResponse.json({ ok: true, added: data.length });
}
