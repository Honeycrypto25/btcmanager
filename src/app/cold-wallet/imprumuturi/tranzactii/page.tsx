export const dynamic = "force-dynamic";

import Link from "next/link";
import { requireAdminPage } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getLendOverview } from "@/lib/solana/jupiter-lend";
import { LendTransactions, type SweepDeposit, type PlatformRepay } from "@/components/cold-wallet/LendTransactions";
import { db } from "@/lib/db";
import { chainStatuses } from "@/lib/solana/lend-onchain";
import { GEOD_LEND_POSITION_ID, GEOD_LEND_VAULT_ID } from "@/lib/geod/constants";

// Admin-only. History comes from Fluid's public API (what jup.ag's History tab reads).
// Deposits that came from the bot's monthly sweep (target "Împrumut") are matched by transaction signature.
export default async function LendTransactionsPage({ searchParams }: { searchParams: Promise<{ sweep?: string; tx?: string }> }) {
    const session = await requireAdminPage();
    const { sweep, tx } = await searchParams;
    const userId = (session.user as { id?: string } | undefined)?.id;
    const [lend, sweepRows, repayRows] = await Promise.all([
        getLendOverview(),
        userId
            ? db.solanaSweep.findMany({
                  where: { userId, target: "lend", status: "SUCCESS", txSignature: { not: null } },
                  select: { txSignature: true, manual: true, amountSol: true, createdAt: true },
              })
            : Promise.resolve([]),
        userId ? db.solanaLendRepay.findMany({ where: { userId }, select: { txSignature: true, amountUsdc: true } }) : Promise.resolve([]),
    ]);
    // The bot's own cbBTC deposits are known to the platform even before Fluid lists them.
    const geod = userId ? await db.geodProfitDeposit.findMany({ where: { userId, status: "DEPOSITED", depositSignature: { not: null } } }) : [];
    const positions = lend.positions.map((p) => {
        if (p.vaultId !== GEOD_LEND_VAULT_ID || p.id !== GEOD_LEND_POSITION_ID) return p;
        const listed = new Set((p.actions ?? []).map((a) => a.signature));
        const own = geod
            .filter((d) => !listed.has(d.depositSignature!))
            .map((d, i) => ({
                id: -1 - i,
                type: "deposit",
                at: (d.depositedAt ?? d.createdAt).toISOString(),
                signature: d.depositSignature!,
                signer: "",
                source: "platform" as const,
                status: "success",
                collateralIn: Number(d.cbbtc),
                collateralOut: 0,
                debtIn: 0,
                debtOut: 0,
                collateralInUsd: Number(d.usdc),
                collateralOutUsd: 0,
                debtInUsd: 0,
                debtOutUsd: 0,
            }));
        return { ...p, actions: [...own, ...(p.actions ?? [])] };
    });
    // Cross-check with the chain: is each listed transaction confirmed on Solana?
    const chain = await chainStatuses(positions.flatMap((p) => p.actions ?? []).map((a) => a.signature));
    const repays: Record<string, PlatformRepay> = {};
    for (const r of repayRows) repays[r.txSignature] = { amountUsdc: Number(r.amountUsdc) };
    const sweeps: Record<string, SweepDeposit> = {};
    for (const r of sweepRows) if (r.txSignature) sweeps[r.txSignature] = { manual: r.manual, amountSol: Number(r.amountSol), at: r.createdAt.toISOString() };

    return (
        <DashboardLayout>
            <div className="space-y-6">
                <div>
                    <Link href="/cold-wallet/imprumuturi" className="text-xs text-primary-strong hover:underline">
                        ← Împrumuturi
                    </Link>
                    <h1 className="font-display text-2xl font-medium text-foreground">Tranzacții împrumuturi</h1>
                    <p className="text-sm text-muted">Depuneri, împrumuturi, rambursări și retrageri pe pozițiile Jupiter Lend, cu valoarea în $ din momentul tranzacției.</p>
                </div>
                <LendTransactions lend={{ ...lend, positions }} sweeps={sweeps} repays={repays} initialSweepOnly={sweep === "1"} highlightSig={tx} chain={chain} />
            </div>
        </DashboardLayout>
    );
}
