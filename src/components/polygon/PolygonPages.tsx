import { getGeodSnapshots, recordGeodSnapshot, type GeodSnapshot } from "@/lib/geod/snapshots";
import { getGeodReceipts, syncGeodReceipts } from "@/lib/geod/receipts";
import type { GeodReceiptRow } from "@/lib/geod/receipts-math";
import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { cachedPageData, sessionUserId } from "@/lib/page-cache";
import {
    listPolygonTokenSettings,
    listPolygonLots,
    listPolygonSweeps,
    getPolygonStats,
    getPolygonCurrentPrices,
    getPolygonBotWalletAddress,
    getPolygonGasStatus,
    getPolygonUsdcBalance,
    getPolygonSweepSettings,
    getPolygonSweepDestinationInfo,
    getPolygonFuelStatus,
} from "@/app/actions/polygon";
import { getPolygonUptimes } from "@/lib/bot-uptime";
import { POLYGON_TOKEN_PAGES, type PolygonTokenKey } from "@/lib/polygon/constants";
import { PolygonClient } from "@/components/polygon/PolygonClient";
import { PolygonStatsClient } from "@/components/polygon/PolygonStatsClient";

/**
 * One page per Polygon token bot (GEODNET, MYST). The data is the same as before the split, filtered down to the
 * token's own settings / lots / price / uptime; wallet-level things (USDC sweeps, bot wallet balances) are admin-only
 * because they combine both tokens and a viewer with access to just one token must not see the other's money.
 */

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export async function PolygonBotPage({ tokenKey }: { tokenKey: PolygonTokenKey }) {
    const token = POLYGON_TOKEN_PAGES[tokenKey];
    const session = await requireSectionAccess(token.section);
    const isAdmin = (session.user as { isAdmin?: boolean } | undefined)?.isAdmin === true;

    const [allSettings, botWallet, gasStatus, usdcStatus, sweepSettings, sweepDestination] = await cachedPageData("polygon", sessionUserId(session), () =>
        Promise.all([
            listPolygonTokenSettings(),
            getPolygonBotWalletAddress(),
            getPolygonGasStatus(),
            getPolygonUsdcBalance(),
            getPolygonSweepSettings(),
            getPolygonSweepDestinationInfo(),
        ]),
    );
    const tokenSettings = allSettings.filter((s) => sameAddress(s.tokenAddress, token.address));

    const onSolana = tokenSettings.some((s) => s.chain !== "polygon");

    return (
        <DashboardLayout>
            {onSolana && (
                <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
                    <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100" data-testid="geod-solana-banner">
                        {tokenSettings.some((s) => s.chain === "solana")
                            ? "Botul GEOD lucrează acum pe Solana. Soldurile și gazul de mai jos sunt ale wallet-ului de Polygon."
                            : "Botul GEOD se mută pe Solana: pe Polygon este oprit."}
                        {isAdmin && (
                            <>
                                {" "}
                                <a className="underline" href="/polygon/geod/profit">Wallet Solana, profit în cbBTC și împrumut</a>
                            </>
                        )}
                    </p>
                </div>
            )}
            <PolygonClient
                tokenKey={tokenKey}
                tokenName={token.name}
                tokenAddress={token.address}
                initialTokenSettings={JSON.parse(JSON.stringify(tokenSettings))}
                botWallet={isAdmin ? botWallet : { error: "" }}
                gasStatus={gasStatus}
                usdcStatus={usdcStatus}
                sweepSettings={JSON.parse(JSON.stringify(sweepSettings))}
                sweepDestination={sweepDestination}
            />
        </DashboardLayout>
    );
}

export async function PolygonStatsPage({ tokenKey }: { tokenKey: PolygonTokenKey }) {
    const token = POLYGON_TOKEN_PAGES[tokenKey];
    const session = await requireSectionAccess(token.section);
    const user = session.user as { id?: string; isAdmin?: boolean } | undefined;
    const isAdmin = user?.isAdmin === true;

    const [allSettings, allLots, allSweeps, stats, allPrices, allUptimes, fuelAll] = await cachedPageData("polygon-stats-v2", sessionUserId(session), () =>
        Promise.all([
            listPolygonTokenSettings(),
            listPolygonLots(),
            listPolygonSweeps(),
            getPolygonStats(),
            getPolygonCurrentPrices().catch(() => []),
            user?.id ? getPolygonUptimes(user.id) : Promise.resolve([]),
            getPolygonFuelStatus().catch(() => null),
        ]),
    );

    const tokenSettings = allSettings.filter((s) => sameAddress(s.tokenAddress, token.address));
    const ids = new Set(tokenSettings.map((s) => s.id));
    const lots = allLots.filter((l) => ids.has(l.settingsId));
    const currentPrices = allPrices.filter((p) => ids.has(p.settingsId));
    const uptimes = allUptimes.filter((u) => u.label === token.symbol);
    // Token stock is the token's own number; POL gas is wallet-level, so only the admin gets it.
    const fuel = fuelAll ? { tokens: fuelAll.tokens.filter((t) => ids.has(t.settingsId)), errors: isAdmin ? fuelAll.errors : [], gas: isAdmin ? fuelAll.gas : null } : null;
    // Opening the page also refreshes today's point of the GEOD evolution chart (not cached, never blocks the page).
    let geodHistory: GeodSnapshot[] | null = null;
    let geodReceipts: GeodReceiptRow[] = [];
    if (tokenKey === "geod" && user?.id && tokenSettings.some((s) => s.chain === "solana")) {
        await recordGeodSnapshot(user.id).catch((e) => console.error("GEOD snapshot failed", e));
        geodHistory = await getGeodSnapshots(user.id).catch(() => []);
        await syncGeodReceipts(user.id).catch((e) => console.error("GEOD receipts failed", e));
        geodReceipts = await getGeodReceipts(user.id).catch(() => []);
    }

    return (
        <DashboardLayout>
            <PolygonStatsClient
                tokenKey={tokenKey}
                tokenName={token.name}
                tokenSettings={JSON.parse(JSON.stringify(tokenSettings))}
                lots={JSON.parse(JSON.stringify(lots))}
                sweeps={isAdmin ? JSON.parse(JSON.stringify(allSweeps)) : []}
                stats={stats}
                currentPrices={currentPrices}
                uptimes={uptimes}
                fuel={fuel}
                geodHistory={geodHistory}
                geodReceipts={geodReceipts}
            />
        </DashboardLayout>
    );
}
