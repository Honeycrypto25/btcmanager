export const dynamic = "force-dynamic";

import { requireAdminPage } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getLendOverview } from "@/lib/solana/jupiter-lend";
import { LendPositions } from "@/components/cold-wallet/LendPositions";
import { LendCharts } from "@/components/cold-wallet/LendCharts";
import { LendAlert, LendPlanner } from "@/components/cold-wallet/LendPlanner";
import { LoansRefreshButton } from "@/components/cold-wallet/LoansRefreshButton";
import { LoanTabs, type LoanTab } from "@/components/cold-wallet/LoanTabs";
import Link from "next/link";
import { LoansHero } from "@/components/cold-wallet/LoansHero";
import { LendBotFuel, type BotOverview } from "@/components/cold-wallet/LendBotFuel";
import { LendRepay } from "@/components/cold-wallet/LendRepay";
import { listSolanaLots, getSolanaFuelStatus } from "@/app/actions/solana";
import { getSolPriceUsd } from "@/lib/solana/jupiter";
import { getDailySolPrice } from "@/lib/solana/sol-price-daily";
import { lendCapLtv } from "@/lib/solana/lend-config";
import { checkLendAlerts } from "@/lib/email/lend-alert";
import { PENDING_STATUSES } from "@/components/solana/shared";

/** Bot wallet USDC + SOL waiting in sell orders. Never throws — the loan page must load without it. */
async function getBotOverview(): Promise<BotOverview> {
    const [fuelRes, lotsRes, priceRes] = await Promise.allSettled([getSolanaFuelStatus(), listSolanaLots(), getSolPriceUsd()]);
    const solPriceUsd = priceRes.status === "fulfilled" ? priceRes.value : null;
    let fuel: BotOverview["fuel"] = null;
    let fuelError: string | null = null;
    if (fuelRes.status === "fulfilled") {
        if ("error" in fuelRes.value) fuelError = fuelRes.value.error;
        else {
            const { usdcBalance, buyAmountUsd, intervalHours, periodHours, daysRemaining, buysLeft, projected } = fuelRes.value;
            fuel = { usdcBalance, buyAmountUsd, intervalHours, periodHours, daysRemaining, buysLeft, projected };
        }
    } else fuelError = fuelRes.reason instanceof Error ? fuelRes.reason.message : String(fuelRes.reason);

    let realized30d: BotOverview["realized30d"] = null;
    if (lotsRes.status === "fulfilled") {
        const since = Date.now() - 30 * 24 * 3600 * 1000;
        const sold = lotsRes.value.filter((l: { status: string; soldAt: Date | string | null }) => l.status === "FILLED" && l.soldAt != null && new Date(l.soldAt).getTime() >= since);
        realized30d = { usd: sold.reduce((s: number, l: { realizedPnlUsd: unknown }) => s + Number(l.realizedPnlUsd ?? 0), 0), count: sold.length };
    }

    let profits: BotOverview["profits"] = [];
    if (lotsRes.status === "fulfilled") {
        profits = lotsRes.value
            .filter((l: { status: string; soldAt: Date | string | null }) => l.status === "FILLED" && l.soldAt != null)
            .map((l: { soldAt: Date | string | null; realizedPnlUsd: unknown }) => ({ t: new Date(l.soldAt as Date | string).getTime(), usd: Number(l.realizedPnlUsd ?? 0) }));
    }

    let pending: BotOverview["pending"] = null;
    if (lotsRes.status === "fulfilled") {
        const open = lotsRes.value.filter((l: { status: string }) => PENDING_STATUSES.has(l.status));
        const sol = open.reduce((s: number, l: { solRemaining: unknown }) => s + Number(l.solRemaining), 0);
        pending = { count: open.length, sol, usd: solPriceUsd != null ? sol * solPriceUsd : 0 };
    }
    return { fuel, fuelError, pending, realized30d, profits, solPriceUsd };
}

// Admin-only, like the rest of the Cold wallet section. Read-only: it only
// reads Jupiter Lend (positions) and Fluid (history) for the wallets in
// JUPITER_LEND_WALLETS. Neither call can fail the page — errors show as a note.
export default async function ColdWalletLoansPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
    await requireAdminPage();
    const { tab } = await searchParams;
    const [lend, bot, solDaily] = await Promise.all([getLendOverview({ record: true }), getBotOverview(), getDailySolPrice()]);
    const capLtv = lendCapLtv();
    // Opening the page also checks the LTV steps (deduped, never blocks the page).
    await checkLendAlerts(lend.positions, capLtv).catch(() => null);

    const isSol = (symbol: string) => /^w?sol$/i.test(symbol);
    const repayable = lend.positions.filter((p) => !p.isLiquidated && p.debt.amount > 0 && isSol(p.collateral.symbol));
    // One tab per loan, SOL first. The bot's fuel, repayments and the planner are about SOL only.
    const ordered = [...lend.positions].sort((a, b) => Number(isSol(b.collateral.symbol)) - Number(isSol(a.collateral.symbol)));
    const tabs: LoanTab[] = ordered.map((p) => {
        const sol = isSol(p.collateral.symbol);
        return {
            key: `${p.vaultId}-${p.id}`,
            label: `${p.collateral.symbol} / ${p.debt.symbol} #${p.id}`,
            color: sol ? "#9b7bff" : /btc/i.test(p.collateral.symbol) ? "#f7931a" : "#d6a24c",
            content: (
                <>
                    <LendPositions lend={{ ...lend, positions: [p] }} capLtv={capLtv} solDaily={solDaily} />
                    {sol && <LendBotFuel bot={bot} />}
                    {sol && repayable.some((r) => r.id === p.id) && (
                        <LendRepay
                            positions={[{ vaultId: p.vaultId, id: p.id, label: `${p.collateral.symbol}/${p.debt.symbol} #${p.id}`, debtAmount: p.debt.amount, debtSymbol: p.debt.symbol }]}
                            usdcBalance={bot.fuel?.usdcBalance ?? null}
                            buyAmountUsd={bot.fuel?.buyAmountUsd ?? null}
                        />
                    )}
                    {sol && <LendPlanner p={p} bot={bot} capLtv={capLtv} />}
                    {/btc/i.test(p.collateral.symbol) && (
                        <p className="text-sm text-muted">
                            Aici intră profitul botului GEOD.{" "}
                            <Link href="/polygon/geod/profit" className="text-primary underline">
                                Vezi cumpărările și prețul mediu
                            </Link>
                        </p>
                    )}
                    <LendCharts p={p} fetchedAt={lend.fetchedAt} capLtv={capLtv} />
                </>
            ),
        };
    });

    return (
        <DashboardLayout>
            <div className="stagger space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="font-display text-2xl font-medium text-foreground">Împrumuturi</h1>
                        <p className="text-sm text-muted">Pozițiile de împrumut Jupiter Lend din cold wallet — colateral, datorie, dobânzi și cât de departe e lichidarea.</p>
                    </div>
                    <LoansRefreshButton />
                </div>
                <LendAlert positions={lend.positions} capLtv={capLtv} />
                <LoansHero lend={lend} />
                {/* without positions (not configured, or Jupiter unreachable) the positions card explains why */}
                {tabs.length ? <LoanTabs tabs={tabs} initial={tab} /> : <LendPositions lend={lend} capLtv={capLtv} solDaily={solDaily} />}
            </div>
        </DashboardLayout>
    );
}
