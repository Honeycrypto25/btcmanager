import "server-only";
import { db } from "@/lib/db";
import { getTokenPriceUsd } from "@/lib/solana/jupiter";
import { getSplTokenBalance } from "@/lib/solana/wallet";
import { GEOD_MINT } from "./constants";
import { geodWalletAddress } from "./wallet";

export interface GeodSnapshot {
    day: string;
    wallet: number;
    inOrders: number;
    priceUsd: number | null;
}

/** Saves today's GEOD balance (the latest reading of the day wins). Does nothing until the bot works on Solana. */
export async function recordGeodSnapshot(userId: string): Promise<void> {
    const s = await db.polygonTokenSettings.findFirst({ where: { userId, tokenSymbol: "GEOD", chain: "solana" } });
    if (!s) return;
    const [wallet, lots, priceUsd] = await Promise.all([
        geodWalletAddress().then((a) => getSplTokenBalance(a, GEOD_MINT)),
        db.polygonTokenLot.findMany({ where: { settingsId: s.id, status: { in: ["OPEN", "PENDING_BUYBACK_ORDER"] } }, select: { tokenSold: true } }),
        getTokenPriceUsd(GEOD_MINT).catch(() => null),
    ]);
    const day = new Date().toISOString().slice(0, 10);
    const data = { wallet, inOrders: lots.reduce((a, l) => a + Number(l.tokenSold), 0), priceUsd };
    await db.geodBalanceSnapshot.upsert({ where: { userId_day: { userId, day } }, create: { userId, day, ...data }, update: data });
}

export async function getGeodSnapshots(userId: string): Promise<GeodSnapshot[]> {
    const rows = await db.geodBalanceSnapshot.findMany({ where: { userId }, orderBy: { day: "asc" } });
    return rows.map((r) => ({ day: r.day, wallet: r.wallet, inOrders: r.inOrders, priceUsd: r.priceUsd }));
}
