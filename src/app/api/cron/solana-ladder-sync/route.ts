export const runtime = "nodejs";
export const maxDuration = 120;

import { NextRequest, NextResponse } from "next/server";
import { syncLadderForAllUsers } from "@/lib/solana/ladder";
import { expirePageCache } from "@/lib/page-cache";
import { syncAllBotOrders } from "@/lib/orders-sync";

/**
 * Light sync for the Solana ladder: settles executed limit buys and deposits their SOL as collateral right away.
 * Called every 30 minutes by a GitHub Actions schedule (.github/workflows/ladder-sync.yml), because Vercel Hobby
 * crons can only run once a day. Protected by the same CRON_SECRET as the other cron routes. Does nothing (and
 * costs almost nothing) when no order is open and nothing waits to be deposited.
 */
export async function GET(req: NextRequest) {
    const authHeader = req.headers.get("authorization");
    const expected = `Bearer ${process.env.CRON_SECRET}`;
    if (!process.env.CRON_SECRET || authHeader !== expected) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Who started this run: GitHub passes its event name (schedule / workflow_dispatch); anything else = external.
    const t = req.nextUrl.searchParams.get("trigger");
    const trigger = t === "schedule" ? "automat" : t === "workflow_dispatch" ? "manual" : "extern";
    const results = await syncLadderForAllUsers(trigger);
    // Same pass also checks the open orders of the Solana, EVA, GEODNET and MYST bots (settles fills; never buys).
    let bots: Awaited<ReturnType<typeof syncAllBotOrders>> = [];
    try {
        bots = await syncAllBotOrders(trigger);
    } catch (e) {
        console.error("syncAllBotOrders failed", e);
    }
    const changed = results.some((r) => r.filled > 0 || r.deposit !== null) || bots.some((u) => u.bots.some((b) => b.filled > 0 || b.cancelled > 0));
    if (changed) expirePageCache();
    return NextResponse.json({ results, bots });
}
