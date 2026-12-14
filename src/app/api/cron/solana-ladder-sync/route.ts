export const runtime = "nodejs";
export const maxDuration = 300;

import { NextRequest, NextResponse, after } from "next/server";
import { syncLadderForAllUsers } from "@/lib/solana/ladder";
import { expirePageCache } from "@/lib/page-cache";
import { syncAllBotOrders, type OrdersSyncTrigger } from "@/lib/orders-sync";
import { db } from "@/lib/db";
import { ladderPace } from "@/lib/solana/ladder-pace";
import { recordPoolPings } from "@/lib/mining/pool-ping";
import { checkBlocksFound } from "@/lib/mining/block-check";
import { recordWork } from "@/lib/mining/split";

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
    const ua = req.headers.get("user-agent") ?? "";
    const trigger: OrdersSyncTrigger =
        t === "schedule" ? "github" : t === "workflow_dispatch" ? "manual" : t === "cloudflare" ? "cloudflare" : t === "cronjob" || /cron-job\.org/i.test(ua) ? "cronjob" : "extern";
    // ?smart=1 (the every-minute Cloudflare trigger): only really run when the market is near an order, or when the
    // other triggers have been quiet for a while. Otherwise answer at once and do nothing.
    // ?quiet=1 (the Cloudflare worker's near-order / price-drop runs): don't write a run-log row when nothing happened.
    let quiet = req.nextUrl.searchParams.get("quiet") === "1";
    if (req.nextUrl.searchParams.get("smart") === "1") {
        const pace = await ladderPace();
        if (!pace.run) return NextResponse.json({ skipped: true, reason: pace.reason });
        quiet = pace.near;
    }
    const results = await syncLadderForAllUsers(trigger, { quiet });
    // Same pass also checks the open orders of the Solana, EVA, GEODNET and MYST bots (settles fills; never buys).
    let bots: Awaited<ReturnType<typeof syncAllBotOrders>> = [];
    try {
        bots = await syncAllBotOrders(trigger);
    } catch (e) {
        console.error("syncAllBotOrders failed", e);
    }
    const changed = results.some((r) => r.filled > 0 || r.deposit !== null) || bots.some((u) => u.bots.some((b) => b.filled > 0 || b.cancelled > 0));
    if (changed) expirePageCache();
    // Closest resting buy order (highest limit price): the Cloudflare worker uses it to know when to run faster.
    let nearestLimit: number | null = null;
    try {
        const top = await db.solanaLadderOrder.aggregate({ where: { status: "PLACED" }, _max: { limitPriceUsd: true } });
        nearestLimit = top._max.limitPriceUsd !== null ? Number(top._max.limitPriceUsd) : null;
    } catch (e) {
        console.error("nearestLimit failed", e);
    }
    // Once an hour (whichever trigger comes first): measure the solo-mining pools for the ranking on /btc/mining, and
    // save each worker's hourly hashrate for the reward split, and look for a block found by a miner (email only then). Runs after the response, reuses this run's database
    // connection, and never affects the sync result. Each step limits itself to one pass per hour.
    after(async () => {
        try {
            await recordPoolPings();
        } catch (e) {
            console.error("recordPoolPings failed", e);
        }
        try {
            await recordWork(); // before the block check, so a split saved for a new block includes this hour
        } catch (e) {
            console.error("recordWork failed", e);
        }
        try {
            await checkBlocksFound();
        } catch (e) {
            console.error("checkBlocksFound failed", e);
        }
    });
    return NextResponse.json({ results, bots, nearestLimit });
}
