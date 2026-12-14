export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAddressHistory, getWorkerHistory } from "@/lib/mining/split";
import { TOKEN_RE, cookieName, verifyAccess } from "@/lib/mining/share";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
const KEY = /^[a-z]{1,3}:[A-Za-z0-9]{20,100}:[\w.\-]{1,64}$/;

/** GET ?key=&days=: the hourly hashrate of one worker, for someone who opened a share link with its password. Read-only. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
    const { token } = await ctx.params;
    if (!TOKEN_RE.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: HEADERS });
    const share = await db.miningShare.findUnique({ where: { token }, select: { id: true, userId: true, passwordHash: true } });
    if (!share) return NextResponse.json({ error: "Not found" }, { status: 404, headers: HEADERS });
    if (!verifyAccess(share, req.cookies.get(cookieName(share.id))?.value)) return NextResponse.json({ error: "locked" }, { status: 401, headers: HEADERS });
    if (req.nextUrl.searchParams.get("all") === "1") return NextResponse.json({ addresses: await getAddressHistory(share.userId) }, { headers: HEADERS });
    const key = req.nextUrl.searchParams.get("key") ?? "";
    if (!KEY.test(key)) return NextResponse.json({ error: "Invalid worker key" }, { status: 400, headers: HEADERS });
    const points = await getWorkerHistory(share.userId, key, Number(req.nextUrl.searchParams.get("days")) || 30);
    return NextResponse.json({ points }, { headers: HEADERS });
}
