export const runtime = "nodejs";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

/** GET: blocks found by the user's miners (newest first), for the "Block found!" banner on /btc/mining. */
export async function GET() {
    const session = await getServerSession(authOptions);
    const userId = (session?.user as { id?: string } | undefined)?.id;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const rows = await db.miningBlockFound.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 });
    const miners = await db.miningMiner.findMany({ where: { userId }, select: { address: true, name: true } });
    const nameOf = new Map(miners.map((m) => [m.address, m.name]));
    return NextResponse.json({
        blocks: rows.map((r) => ({
            txid: r.txid,
            address: r.address,
            name: nameOf.get(r.address) ?? "",
            height: r.height,
            rewardSats: r.rewardSats,
            blockTime: r.blockTime ? r.blockTime.getTime() : null,
        })),
    });
}
