export const dynamic = "force-dynamic";

import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card } from "@/components/ui/core";
import { getGeodInvestment } from "@/lib/geod/summary";
import { geodPositionInfo } from "@/lib/geod/bot";
import { GEOD_LEND_POSITION_ID, GEOD_LEND_URL } from "@/lib/geod/constants";

const usd = (n: number | null) => (n === null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const btc = (n: number) => `${n.toFixed(8)} cbBTC`;

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
    return (
        <div className="rounded-[11px] border border-border bg-background/40 px-3 py-2.5">
            <p className="text-[11px] uppercase tracking-wider text-muted">{label}</p>
            <p className={`mt-0.5 font-mono text-[15px] font-semibold ${tone === "up" ? "text-emerald-400" : tone === "down" ? "text-red-400" : "text-foreground"}`}>{value}</p>
            {sub ? <p className="text-[11px] text-muted">{sub}</p> : null}
        </div>
    );
}

/** Admin only: what the GEOD profit turned into (cbBTC) and the Jupiter Lend position holding it. */
export default async function GeodProfitPage() {
    const session = await getServerSession(authOptions);
    if (!session) redirect("/auth/signin");
    const user = session.user as { id?: string; isAdmin?: boolean };
    if (!user.isAdmin || !user.id) notFound();

    const [inv, position] = await Promise.all([getGeodInvestment(user.id), geodPositionInfo().catch(() => null)]);
    const change = inv.valueNow === null ? null : inv.valueNow - inv.investedUsd;
    const collateralUsd = position && position.cbbtcPrice ? position.supplyCbbtc * position.cbbtcPrice : null;
    const ltv = position && collateralUsd ? position.debtUsdc / collateralUsd : null;
    const liqPrice = position && position.supplyCbbtc > 0 && position.liquidationThreshold > 0 ? position.debtUsdc / (position.supplyCbbtc * position.liquidationThreshold) : null;

    return (
        <DashboardLayout>
            <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6">
                <div>
                    <h1 className="font-display text-2xl font-medium text-foreground">Profit GEOD → cbBTC</h1>
                    <p className="text-sm text-muted">Profitul ciclurilor închise pe Solana, cumpărat în cbBTC și depus ca garanție.</p>
                </div>

                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <Tile label="Profit pus" value={usd(inv.investedUsd)} sub="USDC din GEOD" />
                    <Tile label="Cumpărat" value={btc(inv.cbbtc)} />
                    <Tile label="Valoare acum" value={usd(inv.valueNow)} sub={inv.cbbtcPriceNow ? `cbBTC ${usd(inv.cbbtcPriceNow)}` : undefined} />
                    <Tile
                        label="Diferență"
                        value={change === null ? "—" : `${change >= 0 ? "+" : "−"}${usd(Math.abs(change))}`}
                        sub={change !== null && inv.investedUsd > 0 ? `${((change / inv.investedUsd) * 100).toFixed(1)}%` : undefined}
                        tone={change === null || inv.investedUsd === 0 ? undefined : change >= 0 ? "up" : "down"}
                    />
                </div>
                <p className="text-xs text-muted">
                    În așteptare: {usd(inv.waitingUsd)} (se convertește de la {usd(inv.minConvertUsd)} în sus).
                </p>

                <Card>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[15px] font-semibold text-foreground">Împrumutul Jupiter Lend #{GEOD_LEND_POSITION_ID}</h2>
                        <a className="text-sm text-primary underline" href={GEOD_LEND_URL} target="_blank" rel="noreferrer">
                            Deschide în Jupiter
                        </a>
                    </div>
                    {position ? (
                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                            <Tile label="Garanție" value={btc(position.supplyCbbtc)} sub={usd(collateralUsd)} />
                            <Tile label="Datorie" value={`${position.debtUsdc.toFixed(2)} USDC`} />
                            <Tile label="LTV" value={ltv === null ? "—" : `${(ltv * 100).toFixed(1)}%`} sub={`lichidare la ${(position.liquidationThreshold * 100).toFixed(0)}%`} />
                            <Tile label="Preț de lichidare cbBTC" value={usd(liqPrice)} sub={position.cbbtcPrice ? `acum ${usd(position.cbbtcPrice)}` : undefined} />
                        </div>
                    ) : (
                        <p className="text-sm text-red-400">Poziția nu s-a putut citi acum de la Jupiter.</p>
                    )}
                    <p className="mt-2 text-[11px] text-muted">
                        Garanția include tot ce e în poziție, nu doar cbBTC cumpărat din GEOD. Toate împrumuturile:{" "}
                        <a className="underline" href="/cold-wallet/imprumuturi">
                            pagina Împrumuturi
                        </a>
                        .
                    </p>
                </Card>

                <Card>
                    <h2 className="mb-2 text-[15px] font-semibold text-foreground">Depuneri</h2>
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[520px] text-sm">
                            <thead>
                                <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                                    <th className="py-1.5 pr-3 font-medium">Data</th>
                                    <th className="px-2 py-1.5 text-right font-medium">USD</th>
                                    <th className="px-2 py-1.5 text-right font-medium">cbBTC</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Preț plătit</th>
                                    <th className="px-2 py-1.5 text-right font-medium">Stare</th>
                                </tr>
                            </thead>
                            <tbody>
                                {inv.deposits.map((d) => (
                                    <tr key={d.id} className="border-t border-border">
                                        <td className="py-1.5 pr-3 text-foreground">{d.at.slice(0, 10)}</td>
                                        <td className="px-2 py-1.5 text-right font-mono text-foreground">{usd(d.usd)}</td>
                                        <td className="px-2 py-1.5 text-right font-mono text-foreground">{d.cbbtc.toFixed(8)}</td>
                                        <td className="px-2 py-1.5 text-right font-mono text-muted">{usd(d.priceUsd)}</td>
                                        <td className="px-2 py-1.5 text-right text-xs">
                                            {d.signature ? (
                                                <a className="underline" href={`https://solscan.io/tx/${d.signature}`} target="_blank" rel="noreferrer">
                                                    {d.status === "DEPOSITED" ? "depus" : "cumpărat, nedepus"}
                                                </a>
                                            ) : (
                                                d.status
                                            )}
                                            {d.status !== "DEPOSITED" && d.error ? <span className="block text-red-400">{d.error.slice(0, 80)}</span> : null}
                                        </td>
                                    </tr>
                                ))}
                                {inv.deposits.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className="py-4 text-center text-muted">
                                            Nicio depunere încă.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </Card>
            </div>
        </DashboardLayout>
    );
}
