import "server-only";
import { db } from "@/lib/db";
import { getTokenPriceUsd } from "@/lib/solana/jupiter";
import { CBBTC_MINT, MIN_PROFIT_CONVERT_USD } from "./constants";

/** What the GEOD profit turned into: USD put in, cbBTC bought and deposited, and what it is worth now. */
export interface GeodInvestment {
    investedUsd: number; // profit (USDC) swapped into cbBTC
    cbbtc: number;
    cbbtcPriceNow: number | null;
    valueNow: number | null;
    waitingUsd: number; // realized Solana profit not converted yet (converted from $1 up)
    minConvertUsd: number;
    deposits: { id: string; at: string; usd: number; cbbtc: number; priceUsd: number | null; status: string; signature: string | null; error: string | null }[];
}

export async function getGeodInvestment(userId: string): Promise<GeodInvestment> {
    const [deposits, waiting] = await Promise.all([
        db.geodProfitDeposit.findMany({ where: { userId, status: { in: ["SWAPPED", "DEPOSITED"] } }, orderBy: { createdAt: "desc" } }),
        db.polygonTokenLot.findMany({ where: { userId, chain: "solana", status: "FILLED", migratedAt: null, profitDepositId: null }, select: { usdcProfit: true } }),
    ]);
    const investedUsd = deposits.reduce((s, d) => s + Number(d.usdc), 0);
    const cbbtc = deposits.reduce((s, d) => s + Number(d.cbbtc), 0);
    const cbbtcPriceNow = deposits.length ? await getTokenPriceUsd(CBBTC_MINT).catch(() => null) : null;
    return {
        investedUsd,
        cbbtc,
        cbbtcPriceNow,
        valueNow: cbbtcPriceNow === null ? null : cbbtc * cbbtcPriceNow,
        waitingUsd: waiting.reduce((s, l) => s + Number(l.usdcProfit), 0),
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
