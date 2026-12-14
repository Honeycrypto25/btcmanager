export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { PING_POOLS } from "@/lib/mining/pool-ping";

const MAX_DAYS = 30; // the table keeps 30 days
const MAX_POINTS = 3000;

/**
 * GET ?host=…&port=…&days=1|7|30: every stored latency check of one pool (stratum round trip, taken by the cron),
 * oldest first, as [minutes since 1970, ms or null when the pool did not answer]. Only pools from the ping list.
 */
export async function GET(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!(session?.user as { id?: string } | undefined)?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const host = req.nextUrl.searchParams.get("host") ?? "";
    const port = Number(req.nextUrl.searchParams.get("port"));
    const days = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(req.nextUrl.searchParams.get("days")) || MAX_DAYS)));
    if (!PING_POOLS.some((p) => p.host === host && p.port === port)) return NextResponse.json({ error: "Unknown pool" }, { status: 404 });
    const rows = await db.miningPoolPing.findMany({
        where: { host, port, via: "stratum", t: { gte: new Date(Date.now() - days * 86400000) } },
        orderBy: { t: "desc" },
        take: MAX_POINTS,
        select: { t: true, ms: true },
    });
    rows.reverse();
    return NextResponse.json({ points: rows.map((r) => [Math.floor(r.t.getTime() / 60000), r.ms]) });
}
