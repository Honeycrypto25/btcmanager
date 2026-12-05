"use client";

import React, { useMemo, useState, useTransition } from "react";
import { format } from "date-fns";
import { BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Card, Button, cn } from "@/components/ui/core";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { saveLadderPlan, runLadderNow, stopLadder, reanchorLadder, type LadderPageData } from "@/app/actions/solana-ladder";

const usd = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const sol = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));
const solscan = (sig: string) => `https://solscan.io/tx/${sig}`;

const COLORS = { filled: "#34d399", placed: "#60a5fa", planned: "#6b7280", off: "#374151" };

export function LadderClient({ data }: { data: LadderPageData }) {
    const isAdmin = useIsAdmin();
    const { plan, priceNow, usdcFree, levels, orders, logs } = data;
    const [pending, start] = useTransition();
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [confirm, setConfirm] = useState<"stop" | "reanchor" | null>(null);
    const [form, setForm] = useState({
        enabled: plan?.enabled ?? false,
        budgetUsd: plan?.budgetUsd ?? 300,
        floorPriceUsd: plan?.floorPriceUsd ?? 7.84,
        stepPercent: plan?.stepPercent ?? 10,
        skew: plan?.skew ?? 4,
        reserveUsd: plan?.reserveUsd ?? 0,
        depositToLend: plan?.depositToLend ?? true,
    });

    function act(fn: () => Promise<{ ok: boolean; message: string }>) {
        setMessage(null);
        setConfirm(null);
        start(async () => {
            const r = await fn();
            setMessage({ ok: r.ok, text: r.message });
            if (typeof window !== "undefined") setTimeout(() => window.location.reload(), 600);
        });
    }

    const currentOrders = useMemo(() => (plan ? orders.filter((o) => o.cycle === plan.cycle) : []), [orders, plan]);
    const chart = useMemo(
        () =>
            levels.map((l) => {
                const filled = currentOrders.find((o) => o.levelIndex === l.index && o.status === "FILLED");
                const placed = currentOrders.find((o) => o.levelIndex === l.index && o.status === "PLACED");
                const status = filled ? "Executat" : placed ? "Ordin activ" : l.eligible ? "Planificat" : l.note ?? "Inactiv";
                const amount = filled ? filled.usdcSpent ?? 0 : placed ? placed.amountUsd : l.amountUsd;
                const color = filled ? COLORS.filled : placed ? COLORS.placed : l.eligible ? COLORS.planned : COLORS.off;
                return { price: `$${l.price.toFixed(2)}`, amount, status, color, level: l.index, rawPrice: l.price };
            }),
        [levels, currentOrders],
    );

    const filled = orders.filter((o) => o.status === "FILLED");
    const avg = data.solBought > 0 ? data.spentUsd / data.solBought : null;
    const failedDeposits = orders.filter((o) => o.status === "FILLED" && o.depositStatus === "FAILED").length;
    const waitingDeposits = orders.filter((o) => o.status === "FILLED" && (o.depositStatus === "PENDING" || o.depositStatus === "FAILED"));
    const waitingSol = waitingDeposits.reduce((s, o) => s + (o.solReceived ?? 0), 0);

    const inputCls = "w-28 bg-white/[0.04] border border-border rounded-lg p-1.5 text-foreground text-sm focus:outline-none focus:border-primary";

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-xl font-semibold text-foreground">Plan de cumpărare pe scădere (Solana)</h1>
                <p className="text-sm text-muted mt-1">
                    Ordine limit pe niveluri de preț, cu mai mulți bani la prețurile mici. Fiecare execuție se depune automat ca și colateral în poziția Jupiter Lend, rotunjit în jos la 1 zecimală.
                    Sumele se recalculează zilnic, la rularea botului Solana.
                </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <Card className="p-4"><div className="text-xs text-faint">Preț SOL</div><div className="text-lg text-foreground">{usd(priceNow)}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">USDC liber în portofel</div><div className="text-lg text-foreground">{usd(usdcFree)}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">Cheltuit din buget</div><div className="text-lg text-foreground">{usd(data.spentUsd)}{plan ? <span className="text-xs text-faint"> / {usd(plan.budgetUsd, 0)}</span> : null}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">SOL cumpărat</div><div className="text-lg text-foreground">{sol(data.solBought)}</div><div className="text-xs text-faint">{avg ? `preț mediu ${usd(avg)}` : "—"}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">SOL depus în colateral</div><div className="text-lg text-foreground">{sol(data.solDeposited)}</div><div className="text-xs text-faint">{waitingSol > 0 ? `${sol(waitingSol)} în așteptare` : ""}</div></Card>
            </div>

            {failedDeposits > 0 && (
                <Card className="p-4 border-red-400/30">
                    <p className="text-sm text-red-300">
                        {failedDeposits} depuneri în colateral au eșuat. SOL-ul e în siguranță în portofelul botului și se reîncearcă la fiecare rulare zilnică, sau apasă „Rulează acum”.
                    </p>
                </Card>
            )}
            {plan?.depositToLend && !data.lendConfigured && (
                <Card className="p-4 border-amber-400/30">
                    <p className="text-sm text-amber-300">
                        Depunerea în colateral folosește poziția Lend din setările Solana (aceeași ca la retragerea lunară) și variabila SOLANA_SWEEP_DESTINATION. Una dintre ele lipsește, deci SOL-ul cumpărat rămâne în portofel.
                    </p>
                </Card>
            )}

            <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-medium text-foreground">Setări plan</h2>
                    {plan && <span className="text-xs text-faint">Ancorat la {usd(plan.anchorPriceUsd)} · ciclul {plan.cycle}</span>}
                </div>
                <div className="flex flex-wrap items-end gap-4 text-sm text-muted">
                    <label className="space-y-1"><div className="text-xs text-faint">Buget total (USDC)</div><input type="number" step="any" disabled={!isAdmin} value={form.budgetUsd} onChange={(e) => setForm({ ...form, budgetUsd: Number(e.target.value) })} className={inputCls} /></label>
                    <label className="space-y-1"><div className="text-xs text-faint">Preț minim ($)</div><input type="number" step="any" disabled={!isAdmin} value={form.floorPriceUsd} onChange={(e) => setForm({ ...form, floorPriceUsd: Number(e.target.value) })} className={inputCls} /></label>
                    <label className="space-y-1"><div className="text-xs text-faint">Pas între niveluri (%)</div><input type="number" step="any" disabled={!isAdmin} value={form.stepPercent} onChange={(e) => setForm({ ...form, stepPercent: Number(e.target.value) })} className={inputCls} /></label>
                    <label className="space-y-1"><div className="text-xs text-faint">Factor jos/sus</div><input type="number" step="any" disabled={!isAdmin} value={form.skew} onChange={(e) => setForm({ ...form, skew: Number(e.target.value) })} className={inputCls} /></label>
                    <label className="space-y-1"><div className="text-xs text-faint">Rezervă USDC liberă</div><input type="number" step="any" disabled={!isAdmin} value={form.reserveUsd} onChange={(e) => setForm({ ...form, reserveUsd: Number(e.target.value) })} className={inputCls} /></label>
                </div>
                <div className="flex flex-wrap items-center gap-5 text-sm text-muted">
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={!isAdmin} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-4 w-4 accent-primary" />Plan activ</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={!isAdmin} checked={form.depositToLend} onChange={(e) => setForm({ ...form, depositToLend: e.target.checked })} className="h-4 w-4 accent-primary" />Depune automat în colateral</label>
                </div>
                <p className="text-xs text-faint">
                    „Factor jos/sus” = de câte ori primește mai mult cel mai de jos nivel față de cel mai de sus (1 = sume egale). Ordinele mai mici de $5 sunt eliminate, începând cu cele mai de sus.
                </p>

                {isAdmin && (
                    <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-3">
                        <Button size="sm" variant="primary" disabled={pending} onClick={() => act(async () => { const r = await saveLadderPlan(form); return { ok: r.ok, message: r.message }; })}>Salvează</Button>
                        <Button size="sm" variant="secondary" disabled={pending || !plan} onClick={() => act(runLadderNow)}>{pending ? "Se rulează..." : "Rulează acum"}</Button>
                        {confirm === "reanchor" ? (
                            <>
                                <Button size="sm" variant="primary" disabled={pending} onClick={() => act(reanchorLadder)}>Confirm re-ancorare</Button>
                                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Renunță</Button>
                            </>
                        ) : (
                            <Button size="sm" variant="outline" disabled={pending || !plan} onClick={() => setConfirm("reanchor")}>Re-ancorează la prețul curent</Button>
                        )}
                        {confirm === "stop" ? (
                            <>
                                <Button size="sm" variant="primary" disabled={pending} onClick={() => act(stopLadder)}>Confirm oprire + anulare ordine</Button>
                                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Renunță</Button>
                            </>
                        ) : (
                            <Button size="sm" variant="outline" disabled={pending || !plan} onClick={() => setConfirm("stop")}>Oprește și anulează ordinele</Button>
                        )}
                        {message && <span className={cn("text-sm", message.ok ? "text-muted" : "text-red-300")}>{message.text}</span>}
                    </div>
                )}
                {plan?.lastRunAt && (
                    <p className={cn("text-xs", plan.lastRunStatus === "error" ? "text-red-300" : "text-faint")}>
                        Ultima rulare: {format(new Date(plan.lastRunAt), "dd.MM.yyyy HH:mm")} — {plan.lastRunNote}
                    </p>
                )}
            </Card>

            {chart.length > 0 && (
                <Card className="p-5">
                    <h2 className="text-sm font-medium text-foreground mb-1">Niveluri și sume</h2>
                    <p className="text-xs text-faint mb-3">Verde = executat, albastru = ordin activ, gri = planificat, închis = inactiv.</p>
                    <ResponsiveContainer width="100%" height={280}>
                        <BarChart data={chart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="price" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" interval={0} angle={-35} textAnchor="end" height={50} />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" tickFormatter={(v) => `$${v}`} />
                            <Tooltip
                                contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                formatter={(v, _n, p) => [usd(Number(v)), (p?.payload as { status?: string } | undefined)?.status ?? ""]}
                                labelFormatter={(l) => `Nivel la ${l}`}
                            />
                            <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                                {chart.map((c) => <Cell key={c.level} fill={c.color} />)}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>

                    <div className="overflow-x-auto mt-4">
                        <table className="w-full text-xs text-muted">
                            <thead className="text-faint text-left"><tr><th className="py-1 pr-3">#</th><th className="pr-3">Preț</th><th className="pr-3">Față de preț</th><th className="pr-3">Sumă</th><th className="pr-3">SOL estimat</th><th>Stare</th></tr></thead>
                            <tbody>
                                {chart.map((c) => (
                                    <tr key={c.level} className="border-t border-white/[0.05]">
                                        <td className="py-1 pr-3">{c.level}</td>
                                        <td className="pr-3">{usd(c.rawPrice)}</td>
                                        <td className="pr-3">{priceNow ? `${(((c.rawPrice - priceNow) / priceNow) * 100).toFixed(1)}%` : "—"}</td>
                                        <td className="pr-3">{c.amount > 0 ? usd(c.amount) : "—"}</td>
                                        <td className="pr-3">{c.amount > 0 ? sol(c.amount / c.rawPrice) : "—"}</td>
                                        <td>{c.status}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            <Card className="p-5">
                <h2 className="text-sm font-medium text-foreground mb-3">Achiziții ({filled.length})</h2>
                {filled.length === 0 ? (
                    <p className="text-sm text-faint">Încă nicio execuție.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-muted">
                            <thead className="text-faint text-left"><tr><th className="py-1 pr-3">Data</th><th className="pr-3">Nivel</th><th className="pr-3">Preț efectiv</th><th className="pr-3">USDC</th><th className="pr-3">SOL net</th><th className="pr-3">Colateral</th><th>Tranzacții</th></tr></thead>
                            <tbody>
                                {filled.map((o) => (
                                    <tr key={o.id} className="border-t border-white/[0.05] align-top">
                                        <td className="py-1 pr-3">{o.filledAt ? format(new Date(o.filledAt), "dd.MM.yyyy HH:mm") : "—"}</td>
                                        <td className="pr-3">{o.levelIndex} ({usd(o.limitPriceUsd)})</td>
                                        <td className="pr-3">{o.usdcSpent && o.solReceived ? usd(o.usdcSpent / o.solReceived) : "—"}</td>
                                        <td className="pr-3">{usd(o.usdcSpent)}</td>
                                        <td className="pr-3">{sol(o.solReceived)}</td>
                                        <td className="pr-3">
                                            {o.depositStatus === "DONE" ? <span className="text-emerald-300">depus {sol(o.depositedSol)}</span>
                                                : o.depositStatus === "FAILED" ? <span className="text-red-300" title={o.depositError ?? ""}>eșuat, se reîncearcă</span>
                                                : o.depositStatus === "PENDING" ? <span className="text-amber-300">în așteptare</span>
                                                : <span className="text-faint">fără depunere</span>}
                                        </td>
                                        <td className="space-x-2">
                                            {o.fillTx && <a className="underline" target="_blank" rel="noreferrer" href={solscan(o.fillTx)}>cumpărare</a>}
                                            {o.depositTx && <a className="underline" target="_blank" rel="noreferrer" href={solscan(o.depositTx)}>depunere</a>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <Card className="p-5">
                <h2 className="text-sm font-medium text-foreground mb-3">Jurnal</h2>
                {logs.length === 0 ? (
                    <p className="text-sm text-faint">Nicio înregistrare.</p>
                ) : (
                    <ul className="text-xs space-y-1.5 max-h-96 overflow-y-auto">
                        {logs.map((l) => (
                            <li key={l.id} className={cn("break-words", l.level === "error" ? "text-red-300" : l.level === "warn" ? "text-amber-300" : "text-muted")}>
                                <span className="text-faint">{format(new Date(l.createdAt), "dd.MM HH:mm")}</span> · {l.message}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </div>
    );
}
