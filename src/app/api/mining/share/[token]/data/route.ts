export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSplitView } from "@/lib/mining/split";
import { TOKEN_RE, cookieName, verifyAccess } from "@/lib/mining/share";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

/** GET: the same figures as the Mining split page, for someone who opened a share link with its password. Read-only, always. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
    const { token } = await ctx.params;
    if (!TOKEN_RE.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: HEADERS });
    const share = await db.miningShare.findUnique({ where: { token }, select: { id: true, userId: true, passwordHash: true } });
    if (!share) return NextResponse.json({ error: "Not found" }, { status: 404, headers: HEADERS });
    if (!verifyAccess(share, req.cookies.get(cookieName(share.id))?.value)) return NextResponse.json({ error: "locked" }, { status: 401, headers: HEADERS });

    const view = await getSplitView(share.userId, { live: req.nextUrl.searchParams.get("live") === "1" });
    return NextResponse.json({ canEdit: false, live: view.live, asOf: view.asOf, addresses: view.addresses, found: view.found }, { headers: HEADERS });
}
