import "server-only";
import { db } from "@/lib/db";
import { getTokenPriceUsd } from "@/lib/solana/jupiter";
import { getSplTokenBalance, getUsdcBalance } from "@/lib/solana/wallet";
import { CBBTC_MINT, GEOD_MINT, MIN_PROFIT_CONVERT_USD } from "./constants";
import { geodWalletAddress, getSolBalance } from "./wallet";

/** What the GEOD profit turned into: USD put in, cbBTC bought and deposited, and what it is worth now. */
export interface GeodInvestment {
    investedUsd: number; // profit (USDC) swapped into cbBTC
    cbbtc: number;
    cbbtcPriceNow: number | null;
    valueNow: number | null;
    waitingUsd: number; // Solana profit not converted yet (converted from $1 up)
    /** How much of the invested profit comes from cycles whose buy-back order has filled. */
    coverage: { cycles: number; filled: number; investedUsd: number; coveredUsd: number };
    minConvertUsd: number;
    deposits: { id: string; at: string; usd: number; cbbtc: number; priceUsd: number | null; status: string; signature: string | null; error: string | null }[];
}

export async function getGeodInvestment(userId: string): Promise<GeodInvestment> {
    const [deposits, waiting] = await Promise.all([
        db.geodProfitDeposit.findMany({ where: { userId, status: { in: ["SWAPPED", "DEPOSITED"] } }, orderBy: { createdAt: "desc" } }),
        // all booked profit (claimed or not): what is still waiting = this minus what was already converted (only whole dollars are converted, the cents carry over)
        db.polygonTokenLot.findMany({ where: { userId, chain: "solana", migratedAt: null, OR: [{ status: { in: ["PENDING_BUYBACK_ORDER", "OPEN", "FILLED"] } }, { profitDepositId: { not: null } }] }, select: { usdcProfit: true } }),
    ]);
    const lots = await db.polygonTokenLot.findMany({ where: { userId, profitDepositId: { in: deposits.map((d) => d.id) } }, select: { status: true, usdcProfit: true } });
    const filled = lots.filter((l) => l.status === "FILLED");
    const sum = (rows: typeof lots) => rows.reduce((s, l) => s + Number(l.usdcProfit), 0);
    const investedUsd = deposits.reduce((s, d) => s + Number(d.usdc), 0);
    const cbbtc = deposits.reduce((s, d) => s + Number(d.cbbtc), 0);
    const cbbtcPriceNow = deposits.length ? await getTokenPriceUsd(CBBTC_MINT).catch(() => null) : null;
    return {
        investedUsd,
        cbbtc,
        cbbtcPriceNow,
        valueNow: cbbtcPriceNow === null ? null : cbbtc * cbbtcPriceNow,
        coverage: { cycles: lots.length, filled: filled.length, investedUsd: sum(lots), coveredUsd: sum(filled) },
        waitingUsd: Math.max(0, waiting.reduce((s, l) => s + Number(l.usdcProfit), 0) - investedUsd),
        minConvertUsd: MIN_PROFIT_CONVERT_USD,
        deposits: deposits.map((d) => ({
            id: d.id,
            at: (d.depositedAt ?? d.createdAt).toISOString(),
            usd: Number(d.usdc),
            cbbtc: Number(d.cbbtc),
            priceUsd: d.cbbtcPriceUsd === null ? null : Number(d.cbbtcPriceUsd),
            status: d.status,
            signature: d.depositSignature ?? d.swapSignature,
            error: d.error,
        })),
    };
}

/** The Solana bot at a glance: its wallet, its open buy-back orders and when it sells next. */
export interface GeodBotOverview {
    wallet: { address: string; sol: number; usdc: number; geod: number } | null;
    geodPrice: number | null;
    sellUsd: number;
    openOrders: number;
    openUsdc: number;
    nextSellAt: string | null;
    lastError: string | null;
}

export async function getGeodBotOverview(userId: string): Promise<GeodBotOverview | null> {
    const s = await db.polygonTokenSettings.findFirst({ where: { userId, tokenSymbol: "GEOD" } });
    if (!s) return null;
    const [open, wallet, geodPrice] = await Promise.all([
        db.polygonTokenLot.findMany({ where: { settingsId: s.id, chain: "solana", status: "OPEN" }, select: { usdcToBuyback: true } }),
        (async () => {
            const address = await geodWalletAddress();
            const [sol, usdc, geod] = await Promise.all([getSolBalance(address), getUsdcBalance(address), getSplTokenBalance(address, GEOD_MINT)]);
            return { address, sol, usdc, geod };
        })().catch(() => null),
        getTokenPriceUsd(GEOD_MINT).catch(() => null),
    ]);
    return {
        wallet,
        geodPrice,
        sellUsd: Number(s.sellAmountUsd),
        openOrders: open.length,
        openUsdc: open.reduce((a, l) => a + Number(l.usdcToBuyback), 0),
        nextSellAt: s.enabled && s.chain === "solana" && s.lastRunAt ? new Date(s.lastRunAt.getTime() + s.intervalHours * 3_600_000).toISOString() : null,
        lastError: s.lastRunStatus === "error" ? s.lastRunError : null,
    };
}
