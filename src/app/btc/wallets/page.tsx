export const dynamic = "force-dynamic";

import { requireSectionAccess } from "@/lib/permissions";
import { db } from "@/lib/db";
import { getCurrentBtcPrice } from "@/lib/btc";
import { getBtcAth } from "@/lib/btc-ath";
import WalletsPageClient, { type WalletStats, type Movement } from "./WalletsPageClient";
import { cachedPageData, sessionUserId } from "@/lib/page-cache";

export default async function WalletsPage() {
    const session = await requireSectionAccess("btc");

    const { transactions, currentPrice, ath, movements } = await cachedPageData("btc-wallets", sessionUserId(session), async () => {
        const transactions = await db.bitcoinTransaction.findMany({
            select: { walletId: true, amount: true, priceAtTime: true },
        });
        const currentPrice = await getCurrentBtcPrice();
        const ath = await getBtcAth(currentPrice);
        const ev = await db.bitcoinTxEvent.findMany({ orderBy: { timestamp: "desc" }, take: 100, include: { wallet: { select: { name: true } } } });
        const movements: Movement[] = ev.map((e) => ({
            id: e.id,
            wallet: e.wallet.name,
            txid: e.txid,
            direction: e.direction,
            amountBtc: e.amountBtc,
            priceAtTime: e.priceAtTime,
            confirmed: e.confirmed,
            timestamp: e.timestamp.toISOString(),
        }));
        return { transactions, currentPrice, ath, movements };
    });
    const athPrice = ath?.price ?? 0;

    const acc: Record<string, { invested: number; btc: number }> = {};
    for (const tx of transactions) {
        const cur = (acc[tx.walletId] ??= { invested: 0, btc: 0 });
        cur.invested += tx.amount * tx.priceAtTime;
        cur.btc += tx.amount;
    }
    const stats: Record<string, WalletStats> = {};
    for (const [id, a] of Object.entries(acc)) {
        stats[id] = { invested: a.invested, btc: a.btc, valueNow: a.btc * currentPrice, valueAtAth: a.btc * athPrice };
    }

    return <WalletsPageClient stats={stats} athPrice={athPrice} currentPrice={currentPrice} movements={movements} />;
}
