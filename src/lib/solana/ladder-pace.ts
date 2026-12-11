import "server-only";
import { db } from "@/lib/db";
import { getSolPriceUsd } from "./jupiter";

/**
 * (Legacy, no longer used by the Cloudflare worker, which now decides on its own.) How often the ladder should be synced when an external trigger calls every minute (?smart=1).
 *  - Calm market: at most one sync every NORMAL_GAP_MIN minutes (the other triggers — GitHub, cron-job.org — keep
 *    their own 30-minute rhythm; this one fills in if they miss).
 *  - Near an order: when the SOL price is within LADDER_FAST_PCT percent (default 4) above the closest resting buy
 *    order, or already at/below it, every call runs (once a minute), so a fill is settled and deposited fast.
 * A skipped call costs one price request and one query, nothing else.
 */

const NORMAL_GAP_MIN = 25;

export interface LadderPace {
    run: boolean;
    near: boolean;
    reason: string;
}

export async function ladderPace(): Promise<LadderPace> {
    const pctRaw = Number(process.env.LADDER_FAST_PCT);
    const fastPct = Number.isFinite(pctRaw) && pctRaw > 0 ? pctRaw : 4;
    try {
        const open = await db.solanaLadderOrder.findMany({ where: { status: "PLACED" }, select: { limitPriceUsd: true } });
        if (open.length > 0) {
            const price = await getSolPriceUsd();
            const closest = Math.max(...open.map((o) => Number(o.limitPriceUsd)));
            if (closest > 0 && price > 0) {
                const gapPct = (price / closest - 1) * 100;
                if (gapPct <= fastPct) return { run: true, near: true, reason: `preț ${price.toFixed(2)} la ${gapPct.toFixed(1)}% de cel mai apropiat ordin (${closest.toFixed(2)})` };
            }
        }
    } catch (err) {
        // Price or DB trouble: fall through to the calm-market rule rather than skip silently forever.
        console.warn("[ladder-pace] near check failed:", (err as Error).message);
    }
    const last = await db.botRun.findFirst({ where: { bot: "LADDER_SYNC" }, orderBy: { runAt: "desc" }, select: { runAt: true } });
    const minutes = last ? (Date.now() - last.runAt.getTime()) / 60_000 : Infinity;
    if (minutes >= NORMAL_GAP_MIN) return { run: true, near: false, reason: `ultima sincronizare acum ${Number.isFinite(minutes) ? Math.round(minutes) : "?"} min` };
    return { run: false, near: false, reason: `ultima sincronizare acum ${Math.round(minutes)} min, piață calmă` };
}
