import { db } from "./db";
import { reconcileSolanaOrdersForUser } from "./solana/dca";
import { reconcileEvaOrdersForUser } from "./solana/eva-dca";
import { reconcilePolygonOrdersForSettings } from "./polygon/reverse-dca";

/**
 * Light check of the open orders of every bot (Solana, EVA, GEODNET, MYST) between the daily crons: each bot's own
 * reconcile compares its open orders with Jupiter / 1inch in ONE batched call and settles the ones that filled
 * (same code, emails and notifications as the daily run). It never buys or places a new order. At most once an hour.
 */
export type OrdersSyncTrigger = "github" | "cloudflare" | "cronjob" | "manual" | "extern";

interface BotCheck {
    label: string;
    checked: number;
    filled: number;
    cancelled: number;
    error?: string;
}

/** 55 min, so a trigger that fires a few minutes early/late still lands in the next hourly slot. */
const MIN_INTERVAL_MS = 55 * 60_000;

const open = (c: BotCheck) => Math.max(0, c.checked - c.filled - c.cancelled);

export async function syncAllBotOrders(trigger: OrdersSyncTrigger = "extern"): Promise<{ userId: string; bots: BotCheck[] }[]> {
    const [sol, eva, poly] = await Promise.all([
        db.solanaSettings.findMany({ select: { userId: true } }),
        db.evaSettings.findMany({ select: { userId: true } }),
        db.polygonTokenSettings.findMany({ select: { id: true, userId: true, tokenSymbol: true } }),
    ]);
    const users = [...new Set([...sol.map((s) => s.userId), ...eva.map((s) => s.userId), ...poly.map((s) => s.userId)])];
    const out: { userId: string; bots: BotCheck[] }[] = [];

    for (const userId of users) {
        // Bots are checked at most once an hour, however often the endpoint is called (GitHub + external trigger).
        const last = await db.botRun.findFirst({ where: { userId, bot: "ORDERS_SYNC" }, orderBy: { runAt: "desc" }, select: { runAt: true } });
        if (last && Date.now() - last.runAt.getTime() < MIN_INTERVAL_MS) continue;
        const bots: BotCheck[] = [];
        const run = async (label: string, fn: () => Promise<{ checked: number; filled: number; cancelled: number }>) => {
            try {
                bots.push({ label, ...(await fn()) });
            } catch (e) {
                bots.push({ label, checked: 0, filled: 0, cancelled: 0, error: e instanceof Error ? e.message : String(e) });
            }
        };
        if (sol.some((s) => s.userId === userId)) await run("SOL", () => reconcileSolanaOrdersForUser(userId));
        if (eva.some((s) => s.userId === userId)) await run("EVA", () => reconcileEvaOrdersForUser(userId));
        for (const p of poly.filter((s) => s.userId === userId)) await run(p.tokenSymbol, () => reconcilePolygonOrdersForSettings(p.id));
        out.push({ userId, bots });

        const failed = bots.some((b) => b.error);
        const message = `[${trigger}] ` + bots.map((b) => (b.error ? `${b.label}: eroare` : `${b.label}: ${open(b)} deschise${b.filled ? `, ${b.filled} executate` : ""}${b.cancelled ? `, ${b.cancelled} anulate` : ""}`)).join(" · ");
        try {
            await db.botRun.create({ data: { userId, bot: "ORDERS_SYNC", status: failed ? "warn" : "ok", message: (failed ? message + " · " + bots.filter((b) => b.error).map((b) => `${b.label}: ${b.error}`).join("; ") : message).slice(0, 500) } });
            await db.botRun.deleteMany({ where: { userId, bot: "ORDERS_SYNC", runAt: { lt: new Date(Date.now() - 7 * 86400_000) } } });
        } catch (e) {
            console.error("orders-sync log failed", e);
        }
    }
    return out;
}
