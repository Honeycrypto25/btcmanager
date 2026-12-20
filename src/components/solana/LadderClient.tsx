"use client";

import React, { useEffect, useMemo, useState, useTransition } from "react";
import { format } from "date-fns";
import { XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line, ReferenceLine } from "recharts";
import { Maximize2, X } from "lucide-react";
import { Card, Button, cn } from "@/components/ui/core";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import {
    saveLadderPlan,
    addLadderPlan,
    runLadderNow,
    cancelLadderPlan,
    reanchorLadder,
    getLadderPrice,
    type LadderPageData,
    type LadderPlanView,
    type LadderPlanInput,
} from "@/app/actions/solana-ladder";
import { computeLadder, layoutZones, validateZones, zoneNaturalLevels, LADDER_MAX_ZONES, LADDER_ZONE_MIN_ORDER_USD, type LadderZone } from "@/lib/solana/ladder-levels";
import { NearestOrdersCards, type NearOrder } from "@/components/ui/NearestOrdersCards";

const usd = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const sol = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));
const solscan = (sig: string) => `https://solscan.io/tx/${sig}`;
const GREY = "#6b7280";
const FOCUS_GREEN = "#22c55e";

type Msg = { ok: boolean; text: string } | null;

interface TipLevel {
    price: number;
    amountUsd: number;
    note: string | null;
}

/** Hover / focus / tap tooltip listing a zone's orders (price and amount). Fixed position, so scrolling tables never clip it. */
function useLevelTip() {
    const [tip, setTip] = useState<{ x: number; y: number; title: string; levels: TipLevel[] } | null>(null);
    const bind = (title: string, levels: TipLevel[]) => ({
        tabIndex: 0,
        onMouseEnter: (e: React.MouseEvent) => setTip({ x: e.clientX, y: e.clientY, title, levels }),
        onMouseMove: (e: React.MouseEvent) => setTip((t) => (t ? { ...t, x: e.clientX, y: e.clientY } : t)),
        onMouseLeave: () => setTip(null),
        onFocus: (e: React.FocusEvent<HTMLElement>) => {
            const r = e.currentTarget.getBoundingClientRect();
            setTip({ x: r.left + 24, y: r.bottom - 8, title, levels });
        },
        onBlur: () => setTip(null),
        // touch screens have no hover: a tap opens it, the next tap closes it
        onClick: (e: React.MouseEvent) => {
            if (typeof window !== "undefined" && window.matchMedia?.("(hover: none)").matches) setTip((t) => (t ? null : { x: e.clientX, y: e.clientY, title, levels }));
        },
    });
    let node: React.ReactNode = null;
    if (tip) {
        const placed = tip.levels.filter((l) => l.amountUsd > 0);
        const total = placed.reduce((sum, l) => sum + l.amountUsd, 0);
        const height = 70 + tip.levels.length * 18;
        const left = Math.max(8, Math.min(tip.x + 14, (typeof window !== "undefined" ? window.innerWidth : 1200) - 300));
        const below = tip.y + 16;
        const top = typeof window !== "undefined" && below + height > window.innerHeight ? Math.max(8, tip.y - height - 8) : below;
        node = (
            <div role="tooltip" data-testid="level-tip" className="pointer-events-none fixed z-50 w-72 rounded-lg border border-border bg-[#111] p-3 text-xs text-muted shadow-xl" style={{ left, top }}>
                <div className="mb-1 text-foreground">{tip.title}</div>
                <table className="w-full">
                    <tbody>
                        {tip.levels.map((l, i) => (
                            <tr key={i} className={l.amountUsd > 0 ? "" : "text-faint"}>
                                <td className="pr-2 py-0.5">{usd(l.price)}</td>
                                <td className="pr-2 text-right">{l.amountUsd > 0 ? usd(l.amountUsd) : "—"}</td>
                                <td className="text-right">{l.amountUsd > 0 ? `≈ ${sol(l.amountUsd / l.price)} SOL` : l.note ?? "inactiv"}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <div className="mt-1 border-t border-white/10 pt-1 text-foreground">{placed.length} ordine · {usd(total)}</div>
            </div>
        );
    }
    return { bind, node };
}

interface PriceRow {
    day: string;
    close: number | null;
    [key: string]: number | string | null | undefined;
}

interface LineSpec {
    key: string;
    price: number;
    color: string;
    status: "filled" | "placed" | "planned";
}

/** Price line + one horizontal line per level (plan colour; style = status) + purchase dots (plan colour). */
function PriceChart({ rows, domain, lines, plans, height }: { rows: PriceRow[]; domain: [number, number]; lines: LineSpec[]; plans: LadderPlanView[]; height: number }) {
    return (
        <ResponsiveContainer width="100%" height={height}>
            <LineChart data={rows}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" minTickGap={40} />
                <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" domain={domain} tickFormatter={(v) => `$${v}`} />
                <Tooltip
                    contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                    formatter={(v, name) => {
                        const nm = String(name);
                        return [usd(Number(v)), nm === "close" ? "Preț" : `Achiziție ${plans.find((p) => `buy_${p.plan.id}` === nm)?.plan.name ?? ""}`];
                    }}
                />
                {lines
                    .filter((l) => l.price >= domain[0] && l.price <= domain[1])
                    .map((l) => (
                        <ReferenceLine
                            key={l.key}
                            y={l.price}
                            stroke={l.color}
                            strokeWidth={l.status === "filled" ? 2 : 1}
                            strokeDasharray={l.status === "filled" ? undefined : l.status === "placed" ? "6 4" : "2 4"}
                            strokeOpacity={l.status === "planned" ? 0.45 : 0.9}
                        />
                    ))}
                <Line type="monotone" dataKey="close" name="close" stroke="#e5e7eb" strokeWidth={2} dot={false} connectNulls />
                {plans.map((p) => (
                    <Line key={p.plan.id} type="monotone" dataKey={`buy_${p.plan.id}`} name={`buy_${p.plan.id}`} stroke="none" dot={{ r: 5, fill: p.plan.color, stroke: p.plan.color }} activeDot={{ r: 7 }} isAnimationActive={false} />
                ))}
            </LineChart>
        </ResponsiveContainer>
    );
}

function PlanCard({ view, priceNow, isAdmin, depositConfigured, onOpenChart }: { view: LadderPlanView; priceNow: number | null; isAdmin: boolean; depositConfigured: boolean; onOpenChart: () => void }) {
    const { plan } = view;
    const [pending, start] = useTransition();
    const [message, setMessage] = useState<Msg>(null);
    const [open, setOpen] = useState(false);
    const [cancelStep, setCancelStep] = useState<0 | 1 | 2>(0);
    const [typed, setTyped] = useState("");
    const [confirmReanchor, setConfirmReanchor] = useState(false);
    const [form, setForm] = useState<LadderPlanInput>({
        enabled: plan.enabled,
        budgetUsd: plan.budgetUsd,
        floorPriceUsd: plan.floorPriceUsd,
        stepPercent: plan.stepPercent,
        skew: plan.skew,
        reserveUsd: plan.reserveUsd,
        depositToLend: plan.depositToLend,
    });
    const cancelled = plan.status === "CANCELLED";
    const zoned = !!plan.zones && plan.zones.length > 0;
    const zoneTip = useLevelTip();

    function act(fn: () => Promise<{ ok: boolean; message: string }>) {
        setMessage(null);
        start(async () => {
            const r = await fn();
            setMessage({ ok: r.ok, text: r.message });
            setCancelStep(0);
            setConfirmReanchor(false);
            setTimeout(() => window.location.reload(), 700);
        });
    }

    const inputCls = "w-28 bg-white/[0.04] border border-border rounded-lg p-1.5 text-foreground text-sm focus:outline-none focus:border-primary disabled:opacity-60";
    const levelRows = view.levels.map((l) => ({ ...l }));

    return (
        <Card className="p-5 space-y-4" style={{ borderColor: `${plan.color}55` }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: plan.color }} />
                    <h3 className="text-sm font-medium text-foreground">{plan.name}</h3>
                    <span className={cn("text-xs px-2 py-0.5 rounded-full border", cancelled ? "text-red-300 border-red-400/30" : plan.enabled ? "text-emerald-300 border-emerald-400/30" : "text-amber-300 border-amber-400/30")}>
                        {cancelled ? "anulat" : plan.enabled ? "activ" : "oprit"}
                    </span>
                </div>
                <span className="text-xs text-faint">
                    Creat {format(new Date(plan.createdAt), "dd.MM.yyyy")} · {zoned ? `pe intervale, creat la ${usd(plan.anchorPriceUsd)}` : `ancorat la ${usd(plan.anchorPriceUsd)}`} · ciclul {plan.cycle}
                </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-sm">
                <div><div className="text-xs text-faint">Buget</div>{usd(plan.budgetUsd, 0)}</div>
                <div><div className="text-xs text-faint">Cheltuit</div>{usd(view.spentUsd)}</div>
                <div><div className="text-xs text-faint">SOL cumpărat</div>{sol(view.solBought)}</div>
                <div><div className="text-xs text-faint">SOL depus</div>{sol(view.solDeposited)}</div>
                <div><div className="text-xs text-faint">Ordine active</div>{view.openOrders}</div>
            </div>

            {plan.lastRunAt && (
                <p className={cn("text-xs break-words", plan.lastRunStatus === "error" ? "text-red-300" : "text-faint")}>
                    Ultima rulare: {format(new Date(plan.lastRunAt), "dd.MM.yyyy HH:mm")} — {plan.lastRunNote}
                </p>
            )}

            <div>
                <Button size="sm" variant="secondary" onClick={onOpenChart}><Maximize2 className="h-4 w-4" /> Grafic cu ordinele acestui plan</Button>
            </div>

            {!cancelled && (
                <>
                    <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}>{open ? "Ascunde setările și nivelurile" : "Setări și niveluri"}</Button>
                    {open && (
                        <div className="space-y-4">
                            <div className="flex flex-wrap items-end gap-4 text-sm text-muted">
                                <label className="space-y-1"><div className="text-xs text-faint">Buget total (USDC)</div><input type="number" step="any" disabled={!isAdmin} value={form.budgetUsd} onChange={(e) => setForm({ ...form, budgetUsd: Number(e.target.value) })} className={inputCls} /></label>
                                {!zoned && (
                                    <>
                                        <label className="space-y-1"><div className="text-xs text-faint">Preț minim ($)</div><input type="number" step="any" disabled={!isAdmin} value={form.floorPriceUsd} onChange={(e) => setForm({ ...form, floorPriceUsd: Number(e.target.value) })} className={inputCls} /></label>
                                        <label className="space-y-1"><div className="text-xs text-faint">Pas între niveluri (%)</div><input type="number" step="any" disabled={!isAdmin} value={form.stepPercent} onChange={(e) => setForm({ ...form, stepPercent: Number(e.target.value) })} className={inputCls} /></label>
                                        <label className="space-y-1"><div className="text-xs text-faint">Factor jos/sus</div><input type="number" step="any" disabled={!isAdmin} value={form.skew} onChange={(e) => setForm({ ...form, skew: Number(e.target.value) })} className={inputCls} /></label>
                                    </>
                                )}
                                <label className="space-y-1"><div className="text-xs text-faint">Rezervă USDC liberă</div><input type="number" step="any" disabled={!isAdmin} value={form.reserveUsd} onChange={(e) => setForm({ ...form, reserveUsd: Number(e.target.value) })} className={inputCls} /></label>
                            </div>
                            <div className="flex flex-wrap items-center gap-5 text-sm text-muted">
                                <label className="flex items-center gap-2"><input type="checkbox" disabled={!isAdmin} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-4 w-4 accent-primary" />Plan activ</label>
                                <label className="flex items-center gap-2"><input type="checkbox" disabled={!isAdmin} checked={form.depositToLend} onChange={(e) => setForm({ ...form, depositToLend: e.target.checked })} className="h-4 w-4 accent-primary" />Depune automat în colateral</label>
                            </div>
                            {form.depositToLend && !depositConfigured && <p className="text-xs text-amber-300">Depunerea cere poziția Lend din setările Solana și SOLANA_SWEEP_DESTINATION; una lipsește.</p>}
                            <p className="text-xs text-faint">
                                Se depune doar SOL-ul cumpărat de plan, rotunjit în jos la 1 zecimală; restul rămâne în portofel pentru retragerea lunară sau depunere manuală.
                                {zoned
                                    ? `Planul are intervale de preț fixe (nu se pot schimba după creare). Banii fiecărui interval se împart egal între nivelurile lui, iar numărul de niveluri a fost ales la creare ca fiecare ordin să aibă cel puțin $${LADDER_ZONE_MIN_ORDER_USD}.`
                                    : "Factor jos/sus = de câte ori primește mai mult cel mai de jos nivel față de cel mai de sus (1 = sume egale). Ordinele sub $5 sunt eliminate, începând cu cele de sus."}
                            </p>
                            {zoned && plan.zones && (
                                <div className="overflow-x-auto" data-testid="plan-zones">
                                    <table className="w-full text-xs text-muted">
                                        <thead className="text-faint text-left"><tr><th className="py-1 pr-3">Interval</th><th className="pr-3">Procent</th><th className="pr-3">Bani din buget</th><th>Ordine plasate / niveluri</th></tr></thead>
                                        <tbody>
                                            {plan.zones.map((z, zi) => {
                                                const mine = levelRows.filter((l) => l.zone === zi);
                                                return (
                                                    <tr key={zi} {...zoneTip.bind(`Interval ${usd(z.topUsd)} → ${usd(z.bottomUsd)} · ${z.percent}%`, mine.map((l) => ({ price: l.price, amountUsd: l.amountUsd, note: l.note })))} className="border-t border-white/[0.05] cursor-help hover:bg-white/[0.04] focus:bg-white/[0.04] focus:outline-none" data-testid="plan-zone-row">
                                                        <td className="py-1 pr-3">{usd(z.topUsd)} → {usd(z.bottomUsd)}</td>
                                                        <td className="pr-3">{z.percent}%</td>
                                                        <td className="pr-3">{usd((plan.budgetUsd * z.percent) / 100)}</td>
                                                        <td>{mine.filter((l) => l.amountUsd > 0).length} / {mine.length}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                    {zoneTip.node}
                                </div>
                            )}

                            {levelRows.length > 0 && (
                                <div className="overflow-x-auto">
                                    <p className="text-xs text-muted mb-2">
                                        Interval total: {usd(levelRows[0].price)} → {usd(plan.floorPriceUsd)} · {levelRows.length} niveluri, {zoned ? `la cel mult ${plan.stepPercent}% distanță` : `pas ${plan.stepPercent}%`} · creat la {usd(plan.anchorPriceUsd)}
                                    </p>
                                    <table className="w-full text-xs text-muted">
                                        <thead className="text-faint text-left"><tr><th className="py-1 pr-3">#</th><th className="pr-3">Preț</th><th className="pr-3">Interval de preț</th><th className="pr-3">Față de preț</th><th className="pr-3">Sumă</th><th className="pr-3">SOL estimat</th><th>Stare</th></tr></thead>
                                        <tbody>
                                            {levelRows.map((l, i) => (
                                                <tr key={l.index} className="border-t border-white/[0.05]">
                                                    <td className="py-1 pr-3">{l.index}</td>
                                                    <td className="pr-3">{usd(l.price)}</td>
                                                    <td className="pr-3">{usd(l.price)} → {usd(i + 1 < levelRows.length ? levelRows[i + 1].price : plan.floorPriceUsd)}</td>
                                                    <td className="pr-3">{priceNow ? `${(((l.price - priceNow) / priceNow) * 100).toFixed(1)}%` : "—"}</td>
                                                    <td className="pr-3">{l.amountUsd > 0 ? usd(l.amountUsd) : "—"}</td>
                                                    <td className="pr-3">{l.amountUsd > 0 ? sol(l.amountUsd / l.price) : "—"}</td>
                                                    <td>{l.eligible ? "planificat" : l.note ?? "inactiv"}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}

                            {isAdmin && (
                                <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-3">
                                    <Button size="sm" variant="primary" disabled={pending} onClick={() => act(() => saveLadderPlan(plan.id, form))}>Salvează</Button>
                                    <Button size="sm" variant="secondary" disabled={pending} onClick={() => act(runLadderNow)}>{pending ? "Se rulează..." : "Rulează acum"}</Button>
                                    {zoned ? null : confirmReanchor ? (
                                        <>
                                            <Button size="sm" variant="primary" disabled={pending} onClick={() => act(() => reanchorLadder(plan.id))}>Confirm re-ancorare</Button>
                                            <Button size="sm" variant="ghost" onClick={() => setConfirmReanchor(false)}>Renunță</Button>
                                        </>
                                    ) : (
                                        <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirmReanchor(true)}>Re-ancorează la prețul curent</Button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}

            {isAdmin && !cancelled && (
                <div className="border-t border-white/[0.06] pt-3 space-y-2">
                    {cancelStep === 0 && (
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => setCancelStep(1)} className="border-red-400/40 text-red-300">Anulează planul</Button>
                    )}
                    {cancelStep === 1 && (
                        <div className="space-y-2">
                            <p className="text-sm text-red-300">
                                Anularea oprește {plan.name} definitiv și anulează cele {view.openOrders} ordine active (USDC-ul se întoarce în portofel). Achizițiile deja făcute și depunerile în colateral rămân.
                            </p>
                            <div className="flex gap-2">
                                <Button size="sm" variant="outline" onClick={() => setCancelStep(2)} className="border-red-400/40 text-red-300">Continuă</Button>
                                <Button size="sm" variant="ghost" onClick={() => setCancelStep(0)}>Renunță</Button>
                            </div>
                        </div>
                    )}
                    {cancelStep === 2 && (
                        <div className="space-y-2">
                            <p className="text-sm text-muted">Pentru confirmare scrie numele planului: <span className="text-foreground">{plan.name}</span></p>
                            <div className="flex flex-wrap items-center gap-2">
                                <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={plan.name} className="w-40 bg-white/[0.04] border border-border rounded-lg p-1.5 text-foreground text-sm focus:outline-none focus:border-red-400" />
                                <Button size="sm" variant="outline" disabled={pending || typed.trim().toLowerCase() !== plan.name.toLowerCase()} onClick={() => act(() => cancelLadderPlan(plan.id, typed))} className="border-red-400/60 text-red-300">
                                    {pending ? "Se anulează..." : "Anulează definitiv"}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => { setCancelStep(0); setTyped(""); }}>Renunță</Button>
                            </div>
                        </div>
                    )}
                </div>
            )}
            {message && <p className={cn("text-sm", message.ok ? "text-muted" : "text-red-300")}>{message.text}</p>}
        </Card>
    );
}

export function LadderClient({ data }: { data: LadderPageData }) {
    const isAdmin = useIsAdmin();
    const { plans, usdcFree, orders, logs, daily, runs } = data;

    // Live price: refreshed every minute while the page is open.
    const [priceNow, setPriceNow] = useState<number | null>(data.priceNow);
    const [priceAt, setPriceAt] = useState<Date | null>(null);
    useEffect(() => {
        let stopped = false;
        const tick = () => {
            getLadderPrice()
                .then((p) => {
                    if (!stopped && p) {
                        setPriceNow(p);
                        setPriceAt(new Date());
                    }
                })
                .catch(() => undefined);
        };
        const id = setInterval(tick, 60_000);
        return () => {
            stopped = true;
            clearInterval(id);
        };
    }, []);

    const [mountedAt] = useState(() => Date.now()); // fixed at mount — keeps render pure
    const [pending, start] = useTransition();
    const [message, setMessage] = useState<Msg>(null);
    const [expanded, setExpanded] = useState(false);
    // When set, the popup chart highlights this plan (green) and shows the other plans in their own colours.
    const [focusId, setFocusId] = useState<string | null>(null);
    const [onlyDeposits, setOnlyDeposits] = useState(false);
    const [logTab, setLogTab] = useState<"journal" | "runs">("journal");
    useEffect(() => {
        if (!expanded) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") setExpanded(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [expanded]);

    const basePlan = plans.find((p) => p.plan.status === "ACTIVE") ?? plans[0] ?? null;
    // The "Adaugă bani" form copies the step from the first active plan that has a normal grid (a zone plan is never the template).
    const gridBase = plans.find((p) => p.plan.status === "ACTIVE" && !p.plan.zones) ?? plans.find((p) => !p.plan.zones) ?? basePlan;
    const [newBudget, setNewBudget] = useState<number>(gridBase ? gridBase.plan.gridLevels * 6 : 0);
    const [confirmAdd, setConfirmAdd] = useState(false);
    const [addMode, setAddMode] = useState<"grid" | "zones">("grid");
    const [zoneRows, setZoneRows] = useState<{ top: number; bottom: number; percent: number }[]>([
        { top: 50, bottom: 25, percent: 60 },
        { top: 25, bottom: 15, percent: 30 },
        { top: 15, bottom: 5, percent: 10 },
    ]);
    const [firstForm, setFirstForm] = useState<LadderPlanInput>({ enabled: false, budgetUsd: 300, floorPriceUsd: 7.84, stepPercent: 10, skew: 4, reserveUsd: 0, depositToLend: true });

    function act(fn: () => Promise<{ ok: boolean; message: string }>) {
        setMessage(null);
        start(async () => {
            const r = await fn();
            setMessage({ ok: r.ok, text: r.message });
            setConfirmAdd(false);
            setTimeout(() => window.location.reload(), 700);
        });
    }

    const filled = useMemo(() => orders.filter((o) => o.status === "FILLED"), [orders]);
    const planById = useMemo(() => new Map(plans.map((p) => [p.plan.id, p])), [plans]);
    const avg = data.solBought > 0 ? data.spentUsd / data.solBought : null;
    const failedDeposits = orders.filter((o) => o.status === "FILLED" && o.depositStatus === "FAILED").length;
    const waitingSol = orders.filter((o) => o.status === "FILLED" && (o.depositStatus === "PENDING" || o.depositStatus === "FAILED" || o.depositStatus.startsWith("DEPOSITING"))).reduce((s, o) => s + (o.solReceived ?? 0), 0);

    // The 6 resting buy orders closest to the current price, i.e. the ones that would fill first.
    const nearest = useMemo<NearOrder[]>(() => {
        if (!priceNow) return [];
        return orders
            .filter((o) => o.status === "PLACED" && o.limitPriceUsd > 0)
            .map((o) => ({ o, gap: Math.abs(o.limitPriceUsd / priceNow - 1), plan: planById.get(o.planId ?? "") }))
            .sort((a, b) => a.gap - b.gap)
            .slice(0, 6)
            .map(({ o, plan }) => {
                const days = Math.floor((mountedAt - new Date(o.createdAt).getTime()) / 86_400_000);
                return {
                    key: o.id,
                    size: `${plan?.plan.name ?? "Plan"} · ${usd(o.amountUsd)}`,
                    ageLabel: `nivel ${o.levelIndex + 1} · ${days <= 0 ? "azi" : days === 1 ? "de 1 zi" : `de ${days} zile`}`,
                    fromLabel: "Ancoră plan",
                    from: plan?.plan.anchorPriceUsd ?? priceNow,
                    target: o.limitPriceUsd,
                    current: priceNow,
                    lastLabel: "Primești",
                    lastValue: `${sol(o.solPlanned)} SOL`,
                };
            });
    }, [orders, priceNow, planById, mountedAt]);

    const valueNow = priceNow ? data.solBought * priceNow : null;
    const pnl = valueNow !== null ? valueNow - data.spentUsd : null;
    const pnlPct = pnl !== null && data.spentUsd > 0 ? (pnl / data.spentUsd) * 100 : null;
    const collateralValue = priceNow ? data.solDeposited * priceNow : null;

    // Level lines for the price chart: plan colour, style by status of the level in the plan's current cycle.
    const lines = useMemo<LineSpec[]>(() => {
        const out: LineSpec[] = [];
        for (const v of plans) {
            for (const l of v.levels) {
                const f = orders.find((o) => o.planId === v.plan.id && o.cycle === v.plan.cycle && o.levelIndex === l.index && o.status === "FILLED");
                const p = orders.find((o) => o.planId === v.plan.id && o.cycle === v.plan.cycle && o.levelIndex === l.index && o.status === "PLACED");
                if (!f && !p && !l.eligible) continue;
                out.push({ key: `${v.plan.id}-${l.index}`, price: l.price, color: v.plan.color, status: f ? "filled" : p ? "placed" : "planned" });
            }
        }
        return out;
    }, [plans, orders]);

    // Popup view: the focused plan in green, every other plan in its own colour.
    const focusPlan = focusId ? plans.find((p) => p.plan.id === focusId) ?? null : null;
    const modalPlans = useMemo(() => (focusId ? plans.map((v) => (v.plan.id === focusId ? { ...v, plan: { ...v.plan, color: FOCUS_GREEN } } : v)) : plans), [plans, focusId]);
    const modalLines = useMemo(() => (focusId ? lines.map((l) => (l.key.startsWith(`${focusId}-`) ? { ...l, color: FOCUS_GREEN } : l)) : lines), [lines, focusId]);

    const priceRows = useMemo<PriceRow[]>(() => {
        const byDay = new Map<string, PriceRow>();
        for (const d of daily) byDay.set(d.day, { day: d.day, close: d.close });
        const today = new Date().toISOString().slice(0, 10);
        if (priceNow) byDay.set(today, { ...(byDay.get(today) ?? { day: today }), day: today, close: priceNow });
        for (const o of filled) {
            if (!o.filledAt || !o.usdcSpent || !o.solReceived || !o.planId) continue;
            const row = byDay.get(o.filledAt.slice(0, 10));
            if (row) row[`buy_${o.planId}`] = o.usdcSpent / o.solReceived;
        }
        return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
    }, [daily, priceNow, filled]);

    const priceDomain = useMemo<[number, number]>(() => {
        const vals = priceRows.map((r) => r.close ?? 0).filter((v) => v > 0);
        const floors = plans.filter((p) => p.plan.status === "ACTIVE").map((p) => p.plan.floorPriceUsd);
        const lo = Math.min(...vals, ...(floors.length ? floors : [Infinity]));
        const hi = Math.max(...vals, 1);
        return [Math.floor(lo * 0.9), Math.ceil(hi * 1.05)];
    }, [priceRows, plans]);

    // Invested vs current value, one point per purchase plus "now".
    const valueChart = useMemo(() => {
        const closeByDay = new Map(daily.map((d) => [d.day, d.close]));
        const sorted = filled.filter((o) => o.filledAt && o.usdcSpent && o.solReceived).sort((a, b) => (a.filledAt as string).localeCompare(b.filledAt as string));
        let invested = 0;
        let solSum = 0;
        const rows: { label: string; invested: number; value: number }[] = [];
        for (const o of sorted) {
            invested += o.usdcSpent as number;
            solSum += o.solReceived as number;
            const price = closeByDay.get((o.filledAt as string).slice(0, 10)) ?? (o.usdcSpent as number) / (o.solReceived as number);
            rows.push({ label: format(new Date(o.filledAt as string), "dd.MM"), invested: Math.round(invested * 100) / 100, value: Math.round(solSum * price * 100) / 100 });
        }
        if (rows.length > 0 && priceNow) rows.push({ label: "acum", invested: Math.round(invested * 100) / 100, value: Math.round(solSum * priceNow * 100) / 100 });
        return rows;
    }, [filled, daily, priceNow]);

    // Preview of the next plan (anchored to the current price, same step / minimum / factor as the base plan).
    const addPreview = useMemo(() => {
        if (!gridBase || !priceNow || !(newBudget >= 5)) return null;
        const lv = computeLadder({ anchor: priceNow, floor: gridBase.plan.floorPriceUsd, stepPercent: gridBase.plan.stepPercent, skew: gridBase.plan.skew, budgetRemainingUsd: newBudget, priceNow, doneLevels: new Set<number>() }).filter((l) => l.amountUsd > 0);
        return { count: lv.length, min: lv.length ? Math.min(...lv.map((l) => l.amountUsd)) : 0, max: lv.length ? Math.max(...lv.map((l) => l.amountUsd)) : 0, top: lv[0]?.price, bottom: lv[lv.length - 1]?.price };
    }, [gridBase, priceNow, newBudget]);

    // Zone mode: the zones as typed, what is wrong with them (if anything) and what the plan would place.
    const zoneKey = JSON.stringify(zoneRows);
    const zoneList: LadderZone[] = useMemo(() => (JSON.parse(zoneKey) as { top: number; bottom: number; percent: number }[]).map((r) => ({ topUsd: r.top, bottomUsd: r.bottom, percent: r.percent })), [zoneKey]);
    const zonePercentTotal = Math.round(zoneRows.reduce((s, r) => s + (Number(r.percent) || 0), 0) * 100) / 100;
    const zoneError = gridBase ? validateZones(zoneList, gridBase.plan.stepPercent) : "Creează întâi Planul 1.";
    const previewTip = useLevelTip();
    const zonePreview = useMemo(() => {
        if (addMode !== "zones" || !gridBase || !priceNow || zoneError || !(newBudget >= 5)) return null;
        // the same layout the server stores when the plan is created: how many levels each zone gets for this budget
        const laidOut = layoutZones(zoneList, gridBase.plan.stepPercent, newBudget);
        const lv = computeLadder({ anchor: priceNow, floor: Math.min(...zoneList.map((z) => z.bottomUsd)), stepPercent: gridBase.plan.stepPercent, skew: 1, budgetRemainingUsd: newBudget, priceNow, doneLevels: new Set<number>(), zones: laidOut });
        const sorted = laidOut;
        const placedTotal = lv.reduce((s, l) => s + l.amountUsd, 0);
        const rows = sorted.map((z, zi) => {
            const mine = lv.filter((l) => l.zone === zi);
            const active = mine.filter((l) => l.amountUsd > 0);
            const money = active.reduce((s, l) => s + l.amountUsd, 0);
            return {
                zone: z,
                levels: mine.length,
                natural: z.maxLevels ?? zoneNaturalLevels(z, gridBase.plan.stepPercent),
                orders: active.length,
                money,
                share: placedTotal > 0 ? (money / placedTotal) * 100 : 0,
                perOrder: active.length ? money / active.length : 0,
                aboveMarket: mine.filter((l) => l.note === "peste prețul curent").length,
                tooSmall: mine.filter((l) => l.note === "sub suma minimă").length,
                list: mine.map((l) => ({ price: l.price, amountUsd: l.amountUsd, note: l.note })),
            };
        });
        return { rows, orders: lv.filter((l) => l.amountUsd > 0).length, placedTotal };
    }, [addMode, gridBase, priceNow, zoneError, newBudget, zoneList]);
    const nextNumber = plans.length ? Math.max(...plans.map((p) => p.plan.number)) + 1 : 1;

    const visibleLogs = onlyDeposits ? logs.filter((l) => l.message.includes("DEPUNERE ÎN COLATERAL")) : logs;
    const depositConfigured = data.lendConfigured;
    const inputCls = "w-28 bg-white/[0.04] border border-border rounded-lg p-1.5 text-foreground text-sm focus:outline-none focus:border-primary";
    // the zone rows live in grid columns: the input fills its column instead of having a fixed width that spills into the next one
    const zoneCls = "w-full min-w-0 bg-white/[0.04] border border-border rounded-lg p-1.5 text-foreground text-sm focus:outline-none focus:border-primary";

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-xl font-semibold text-foreground">Plan de cumpărare pe scădere (Solana)</h1>
                <p className="text-sm text-muted mt-1">
                    Ordine limit pe niveluri de preț, cu mai mulți bani la prețurile mici. Fiecare execuție se depune automat ca și colateral în poziția Jupiter Lend, rotunjit în jos la 1 zecimală.
                    Sumele se recalculează zilnic, la rularea botului Solana, iar execuțiile se sincronizează și mai des dacă ai activat sincronizarea GitHub.
                </p>
            </div>

            {data.priceMissing && (
                <p className="text-xs text-amber-300" data-testid="price-missing">
                    Prețul SOL nu s-a putut citi acum de la Jupiter. Nivelurile și liniile din grafic sunt calculate de la prețul de referință al fiecărui plan; reîncarcă pagina peste un minut.
                </p>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <Card className="p-4"><div className="text-xs text-faint">Preț SOL</div><div className="text-lg text-foreground">{usd(priceNow)}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">USDC liber în portofel</div><div className="text-lg text-foreground">{usd(usdcFree)}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">Cheltuit (toate planurile)</div><div className="text-lg text-foreground">{usd(data.spentUsd)}{plans.length ? <span className="text-xs text-faint"> / {usd(plans.filter((p) => p.plan.status === "ACTIVE").reduce((s, p) => s + p.plan.budgetUsd, 0), 0)}</span> : null}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">SOL cumpărat</div><div className="text-lg text-foreground">{sol(data.solBought)}</div><div className="text-xs text-faint">{avg ? `preț mediu ${usd(avg)}` : "—"}</div></Card>
                <Card className="p-4"><div className="text-xs text-faint">SOL depus în colateral</div><div className="text-lg text-foreground">{sol(data.solDeposited)}</div><div className="text-xs text-faint">{waitingSol > 0 ? `${sol(waitingSol)} în așteptare` : ""}</div></Card>
            </div>

            <NearestOrdersCards reverse title="Cele mai apropiate 6 ordine de execuție" fmt={(n) => usd(n)} orders={nearest} />

            {filled.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <Card className="p-4"><div className="text-xs text-faint">Valoare acum</div><div className="text-lg text-foreground">{usd(valueNow)}</div><div className="text-xs text-faint">{priceAt ? `actualizat ${format(priceAt, "HH:mm:ss")}` : "se actualizează la 1 minut"}</div></Card>
                    <Card className="p-4"><div className="text-xs text-faint">Profit / pierdere nerealizat</div><div className={cn("text-lg", pnl !== null && pnl >= 0 ? "text-emerald-300" : "text-red-300")}>{pnl === null ? "—" : `${pnl >= 0 ? "+" : ""}${usd(pnl)}`}</div><div className="text-xs text-faint">{pnlPct === null ? "" : `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%`}</div></Card>
                    <Card className="p-4"><div className="text-xs text-faint">Preț mediu / acum</div><div className="text-lg text-foreground">{usd(avg)}</div><div className="text-xs text-faint">{priceNow && avg ? `față de acum ${(((priceNow - avg) / avg) * 100).toFixed(1)}%` : ""}</div></Card>
                    <Card className="p-4"><div className="text-xs text-faint">Colateral depus (valoare)</div><div className="text-lg text-foreground">{usd(collateralValue)}</div><div className="text-xs text-faint">{sol(data.solDeposited)} SOL</div></Card>
                </div>
            )}

            {failedDeposits > 0 && (
                <Card className="p-4 border-red-400/30">
                    <p className="text-sm text-red-300">{failedDeposits} depuneri în colateral au eșuat. SOL-ul e în siguranță în portofelul botului și se reîncearcă automat, sau apasă „Rulează acum” la un plan.</p>
                </Card>
            )}

            {plans.length === 0 && (
                <Card className="p-5 space-y-4">
                    <h2 className="text-sm font-medium text-foreground">Creează Planul 1</h2>
                    <div className="flex flex-wrap items-end gap-4 text-sm text-muted">
                        <label className="space-y-1"><div className="text-xs text-faint">Buget total (USDC)</div><input type="number" step="any" value={firstForm.budgetUsd} onChange={(e) => setFirstForm({ ...firstForm, budgetUsd: Number(e.target.value) })} className={inputCls} /></label>
                        <label className="space-y-1"><div className="text-xs text-faint">Preț minim ($)</div><input type="number" step="any" value={firstForm.floorPriceUsd} onChange={(e) => setFirstForm({ ...firstForm, floorPriceUsd: Number(e.target.value) })} className={inputCls} /></label>
                        <label className="space-y-1"><div className="text-xs text-faint">Pas între niveluri (%)</div><input type="number" step="any" value={firstForm.stepPercent} onChange={(e) => setFirstForm({ ...firstForm, stepPercent: Number(e.target.value) })} className={inputCls} /></label>
                        <label className="space-y-1"><div className="text-xs text-faint">Factor jos/sus</div><input type="number" step="any" value={firstForm.skew} onChange={(e) => setFirstForm({ ...firstForm, skew: Number(e.target.value) })} className={inputCls} /></label>
                    </div>
                    {isAdmin && <Button size="sm" variant="primary" disabled={pending} onClick={() => act(() => saveLadderPlan(null, firstForm))}>Creează Plan 1 (oprit)</Button>}
                    {message && <p className={cn("text-sm", message.ok ? "text-muted" : "text-red-300")}>{message.text}</p>}
                </Card>
            )}

            {priceRows.length > 1 && (
                <Card className="p-5">
                    <div className="flex items-start justify-between gap-3 mb-1">
                        <h2 className="text-sm font-medium text-foreground">Preț SOL, niveluri și achiziții</h2>
                        <Button size="sm" variant="ghost" onClick={() => { setFocusId(null); setExpanded(true); }}><Maximize2 className="h-4 w-4" /> Mărește</Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint mb-3">
                        {plans.map((p) => (
                            <span key={p.plan.id} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: p.plan.color }} />{p.plan.name}{p.plan.status === "CANCELLED" ? " (anulat)" : ""}</span>
                        ))}
                        <span>Linie plină = executat · întreruptă = ordin activ · punctată = planificat · puncte = achiziții</span>
                    </div>
                    <PriceChart rows={priceRows} domain={priceDomain} lines={lines} plans={plans} height={300} />
                </Card>
            )}

            {expanded && (
                <div className="fixed inset-0 z-50 bg-black/80 p-3 sm:p-8 flex items-center justify-center" onClick={() => setExpanded(false)}>
                    <div className="bg-[#111] border border-white/10 rounded-2xl w-full max-w-6xl p-5" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between gap-3 mb-3">
                            <h2 className="text-sm font-medium text-foreground">{focusPlan ? `${focusPlan.plan.name}: ordine, niveluri și achiziții` : "Preț SOL, niveluri și achiziții"}</h2>
                            <Button size="sm" variant="ghost" onClick={() => setExpanded(false)}><X className="h-4 w-4" /> Închide</Button>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint mb-3">
                            {modalPlans.map((p) => (
                                <span key={p.plan.id} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: p.plan.color }} />{p.plan.name}{p.plan.id === focusId ? " (selectat)" : ""}{p.plan.status === "CANCELLED" ? " (anulat)" : ""}</span>
                            ))}
                            <span>Linie plină = executat · întreruptă = ordin activ · punctată = planificat</span>
                        </div>
                        <PriceChart rows={priceRows} domain={priceDomain} lines={modalLines} plans={modalPlans} height={typeof window !== "undefined" ? Math.max(360, Math.min(680, window.innerHeight - 220)) : 520} />
                    </div>
                </div>
            )}

            {valueChart.length > 1 && (
                <Card className="p-5">
                    <h2 className="text-sm font-medium text-foreground mb-1">Investit vs valoare</h2>
                    <p className="text-xs text-faint mb-3">Cât ai pus cumulat (USDC, toate planurile) față de valoarea SOL-ului cumpărat, la prețul zilei achiziției; ultimul punct folosește prețul live.</p>
                    <ResponsiveContainer width="100%" height={240}>
                        <LineChart data={valueChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" tickFormatter={(v) => `$${v}`} />
                            <Tooltip contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }} formatter={(v, name) => [usd(Number(v)), name === "invested" ? "Investit" : "Valoare"]} />
                            <Line type="stepAfter" dataKey="invested" name="invested" stroke="#9ca3af" strokeWidth={2} dot={false} />
                            <Line type="monotone" dataKey="value" name="value" stroke="#34d399" strokeWidth={2} dot={{ r: 3 }} />
                        </LineChart>
                    </ResponsiveContainer>
                </Card>
            )}

            {isAdmin && basePlan && gridBase && (
                <Card className="p-5 space-y-3">
                    <h2 className="text-sm font-medium text-foreground">Adaugă bani → {`Plan ${nextNumber}`}</h2>
                    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Cum se așază ordinele">
                        <Button size="sm" variant={addMode === "grid" ? "primary" : "secondary"} onClick={() => { setAddMode("grid"); setConfirmAdd(false); }}>Ca {gridBase.plan.name} (grilă)</Button>
                        <Button size="sm" variant={addMode === "zones" ? "primary" : "secondary"} onClick={() => { setAddMode("zones"); setConfirmAdd(false); }}>Pe intervale</Button>
                    </div>
                    {addMode === "grid" ? (
                        <p className="text-xs text-faint">
                            Creează un plan nou, ancorat la prețul curent ({usd(priceNow)}), cu același pas, minim și factor ca {gridBase.plan.name}. Nivelurile lui se intercalează între cele existente. Suma propusă = numărul de niveluri din {gridBase.plan.name} ({gridBase.plan.gridLevels}) × $6; o poți schimba.
                        </p>
                    ) : (
                        <p className="text-xs text-faint">
                            Alegi tu intervalele de preț și ce procent din bani primește fiecare. În interval, ordinele sunt la distanțe egale, cel mult cât pasul din {gridBase.plan.name} ({gridBase.plan.stepPercent}%), iar banii intervalului se împart egal între ele. Fiecare ordin are cel puțin ${LADDER_ZONE_MIN_ORDER_USD}: dacă banii unui interval nu ajung pentru toate nivelurile, are mai puține ordine, dar întinse pe tot intervalul, de sus până jos. Procentele se aplică la banii rămași, deci după o execuție sumele se reechilibrează puțin. Un nivel peste prețul curent ({usd(priceNow)}) nu se plasează, iar banii lui merg la celelalte niveluri din interval.
                        </p>
                    )}
                    <div className="flex flex-wrap items-end gap-4 text-sm text-muted">
                        <label className="space-y-1"><div className="text-xs text-faint">Buget nou (USDC)</div><input type="number" step="any" value={newBudget} onChange={(e) => { setNewBudget(Number(e.target.value)); setConfirmAdd(false); }} className={inputCls} /></label>
                        {addMode === "grid" && addPreview && (
                            <div className="text-xs text-faint">
                                {addPreview.count} ordine, ${addPreview.min.toFixed(2)}–${addPreview.max.toFixed(2)} fiecare, de la {usd(addPreview.top)} la {usd(addPreview.bottom)}.
                                {usdcFree !== null && newBudget > usdcFree ? <span className="text-amber-300"> USDC-ul liber ({usd(usdcFree)}) e mai mic decât bugetul; se plasează doar ce încape.</span> : null}
                            </div>
                        )}
                    </div>

                    {addMode === "zones" && (
                        <div className="space-y-3" data-testid="zone-editor">
                            <div className="space-y-2">
                                <div className="hidden sm:grid grid-cols-[2rem_7rem_7rem_7rem_1fr_2rem] gap-2 text-xs text-faint">
                                    <span /><span>De la ($)</span><span>Până la ($)</span><span>% din bani</span><span className="sm:pl-2">Din buget</span><span />
                                </div>
                                {zoneRows.map((r, i) => (
                                    <div key={i} className="grid grid-cols-[2rem_1fr_1fr_1fr] sm:grid-cols-[2rem_7rem_7rem_7rem_1fr_2rem] items-center gap-2 text-sm text-muted" data-testid="zone-row">
                                        <span className="text-xs text-faint">{i + 1}.</span>
                                        <input aria-label={`Interval ${i + 1}: de la`} type="number" step="any" value={r.top} onChange={(e) => { setZoneRows(zoneRows.map((x, j) => (j === i ? { ...x, top: Number(e.target.value) } : x))); setConfirmAdd(false); }} className={zoneCls} />
                                        <input aria-label={`Interval ${i + 1}: până la`} type="number" step="any" value={r.bottom} onChange={(e) => { setZoneRows(zoneRows.map((x, j) => (j === i ? { ...x, bottom: Number(e.target.value) } : x))); setConfirmAdd(false); }} className={zoneCls} />
                                        <input aria-label={`Interval ${i + 1}: procent`} type="number" step="any" value={r.percent} onChange={(e) => { setZoneRows(zoneRows.map((x, j) => (j === i ? { ...x, percent: Number(e.target.value) } : x))); setConfirmAdd(false); }} className={zoneCls} />
                                        <span className="col-span-4 sm:col-span-1 sm:pl-2 text-xs text-faint">{newBudget > 0 ? usd((newBudget * (Number(r.percent) || 0)) / 100) : "—"}</span>
                                        <button type="button" aria-label={`Șterge intervalul ${i + 1}`} disabled={zoneRows.length <= 1} onClick={() => { setZoneRows(zoneRows.filter((_, j) => j !== i)); setConfirmAdd(false); }} className="text-faint hover:text-red-300 disabled:opacity-30 justify-self-end"><X className="h-4 w-4" /></button>
                                    </div>
                                ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <Button size="sm" variant="secondary" disabled={zoneRows.length >= LADDER_MAX_ZONES} onClick={() => { const last = zoneRows[zoneRows.length - 1]; setZoneRows([...zoneRows, { top: last ? last.bottom : 0, bottom: 0, percent: 0 }]); setConfirmAdd(false); }}>+ Interval</Button>
                                <span className={cn("text-xs", Math.abs(zonePercentTotal - 100) <= 0.01 ? "text-emerald-300" : "text-amber-300")} data-testid="zone-total">Total procente: {zonePercentTotal}%{Math.abs(zonePercentTotal - 100) <= 0.01 ? "" : zonePercentTotal < 100 ? ` (mai lipsesc ${Math.round((100 - zonePercentTotal) * 100) / 100}%)` : ` (cu ${Math.round((zonePercentTotal - 100) * 100) / 100}% peste)`}</span>
                            </div>
                            {zoneError && <p className="text-xs text-red-300" data-testid="zone-error">{zoneError}</p>}
                            {zonePreview && (
                                <div className="overflow-x-auto" data-testid="zone-preview">
                                    <table className="w-full text-xs text-muted">
                                        <thead className="text-faint text-left"><tr><th className="py-1 pr-3">Interval</th><th className="pr-3">% cerut → efectiv</th><th className="pr-3">Ordine</th><th className="pr-3">Bani</th><th>Observații</th></tr></thead>
                                        <tbody>
                                            {zonePreview.rows.map((r, i) => (
                                                <tr key={i} {...previewTip.bind(`Interval ${usd(r.zone.topUsd)} → ${usd(r.zone.bottomUsd)} · ${r.zone.percent}%`, r.list)} className="border-t border-white/[0.05] cursor-help hover:bg-white/[0.04] focus:bg-white/[0.04] focus:outline-none" data-testid="zone-preview-row">
                                                    <td className="py-1 pr-3">{usd(r.zone.topUsd)} → {usd(r.zone.bottomUsd)}</td>
                                                    <td className="pr-3">{r.zone.percent}% → {r.share.toFixed(1)}%</td>
                                                    <td className="pr-3">{r.orders}{r.orders ? ` × ${usd(r.perOrder)}` : ""}</td>
                                                    <td className="pr-3">{usd(r.money)}</td>
                                                    <td className="text-amber-300">
                                                        {[
                                                            r.levels === 0 ? `banii intervalului nu ajung nici pentru un ordin de $${LADDER_ZONE_MIN_ORDER_USD}: nu primește ordine, procentul lui merge la celelalte intervale` : null,
                                                            r.levels > 0 && r.orders === 0 && r.aboveMarket === r.levels ? "tot intervalul e peste prețul curent" : null,
                                                            r.levels > 1 && r.levels < r.natural ? `${r.levels} ordine în loc de ${r.natural}, întinse pe tot intervalul (minim $${LADDER_ZONE_MIN_ORDER_USD} pe ordin)` : null,
                                                            r.levels === 1 && r.natural > 1 ? `1 ordin în loc de ${r.natural}, la prețul de jos al intervalului (minim $${LADDER_ZONE_MIN_ORDER_USD} pe ordin)` : null,
                                                            r.orders > 0 && r.aboveMarket > 0 ? `${r.aboveMarket} niveluri peste prețul curent` : null,
                                                            r.orders > 0 && r.tooSmall > 0 ? `${r.tooSmall} din ${r.levels} niveluri scoase (sub $${LADDER_ZONE_MIN_ORDER_USD} pe ordin)` : null,
                                                        ].filter(Boolean).join(" · ")}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                    {previewTip.node}
                                    <p className="mt-2 text-xs text-faint">
                                        Total: {zonePreview.orders} ordine, {usd(zonePreview.placedTotal)} din {usd(newBudget)}. Treci cu mouse-ul peste un interval ca să vezi ordinele lui.
                                        {usdcFree !== null && newBudget > usdcFree ? <span className="text-amber-300"> USDC-ul liber ({usd(usdcFree)}) e mai mic decât bugetul; se plasează doar ce încape.</span> : null}
                                    </p>
                                </div>
                            )}
                        </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                        {confirmAdd ? (
                            <>
                                <Button size="sm" variant="primary" disabled={pending} onClick={() => act(() => addLadderPlan(addMode === "zones" ? { budgetUsd: newBudget, zones: zoneList } : { budgetUsd: newBudget }))}>{pending ? "Se creează..." : `Confirm: creează Plan ${nextNumber} și plasează ordinele`}</Button>
                                <Button size="sm" variant="ghost" onClick={() => setConfirmAdd(false)}>Renunță</Button>
                            </>
                        ) : (
                            <Button size="sm" variant="secondary" disabled={pending || !(newBudget >= 5) || (addMode === "zones" && (!!zoneError || !zonePreview || zonePreview.orders === 0))} onClick={() => setConfirmAdd(true)}>Adaugă bani (plan nou)</Button>
                        )}
                        {message && <span className={cn("text-sm break-words", message.ok ? "text-muted" : "text-red-300")}>{message.text}</span>}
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
                            <thead className="text-faint text-left"><tr><th className="py-1 pr-3">Data</th><th className="pr-3">Plan</th><th className="pr-3">Nivel</th><th className="pr-3">Preț efectiv</th><th className="pr-3">USDC</th><th className="pr-3">SOL net</th><th className="pr-3">Colateral</th><th>Tranzacții</th></tr></thead>
                            <tbody>
                                {filled.map((o) => {
                                    const pv = o.planId ? planById.get(o.planId) : undefined;
                                    return (
                                        <tr key={o.id} className="border-t border-white/[0.05] align-top">
                                            <td className="py-1 pr-3">{o.filledAt ? format(new Date(o.filledAt), "dd.MM.yyyy HH:mm") : "—"}</td>
                                            <td className="pr-3"><span className="inline-flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-full" style={{ background: pv?.plan.color ?? GREY }} />{pv?.plan.name ?? "—"}</span></td>
                                            <td className="pr-3">{o.levelIndex} ({usd(o.limitPriceUsd)})</td>
                                            <td className="pr-3">{o.usdcSpent && o.solReceived ? usd(o.usdcSpent / o.solReceived) : "—"}</td>
                                            <td className="pr-3">{usd(o.usdcSpent)}</td>
                                            <td className="pr-3">{sol(o.solReceived)}</td>
                                            <td className="pr-3">
                                                {o.depositStatus === "DONE" ? <span className="text-emerald-300">depus {sol(o.depositedSol)}</span>
                                                    : o.depositStatus === "FAILED" ? <span className="text-red-300" title={o.depositError ?? ""}>eșuat, se reîncearcă</span>
                                                    : o.depositStatus === "PENDING" ? <span className="text-amber-300">în așteptare</span>
                                                    : o.depositStatus.startsWith("DEPOSITING") ? <span className="text-amber-300">se depune...</span>
                                                    : <span className="text-faint">fără depunere</span>}
                                            </td>
                                            <td className="space-x-2">
                                                {o.fillTx && <a className="underline" target="_blank" rel="noreferrer" href={solscan(o.fillTx)}>cumpărare</a>}
                                                {o.depositTx && <a className="underline" target="_blank" rel="noreferrer" href={solscan(o.depositTx)}>depunere</a>}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <Card className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                    <div className="flex items-center gap-1">
                        {([["journal", "Jurnal"], ["runs", `Rulări (${runs.length})`]] as const).map(([k, label]) => (
                            <button key={k} type="button" onClick={() => setLogTab(k)} className={cn("rounded-md px-3 py-1 text-sm", logTab === k ? "bg-white/10 text-foreground font-medium" : "text-muted hover:text-foreground")}>{label}</button>
                        ))}
                    </div>
                    {logTab === "journal" && (
                        <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={onlyDeposits} onChange={(e) => setOnlyDeposits(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />Doar depunerile în colateral</label>
                    )}
                </div>
                {logTab === "runs" && (
                    <a href="https://github.com/Honeycrypto25/btcmanager/actions/workflows/ladder-sync.yml" target="_blank" rel="noopener noreferrer" className="inline-block mb-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src="https://github.com/Honeycrypto25/btcmanager/actions/workflows/ladder-sync.yml/badge.svg" alt="Solana ladder sync" height={20} />
                    </a>
                )}
                {logTab === "journal" ? (
                    visibleLogs.length === 0 ? (
                        <p className="text-sm text-faint">Nicio înregistrare.</p>
                    ) : (
                        <ul className="text-xs space-y-1.5 max-h-96 overflow-y-auto">
                            {visibleLogs.map((l) => {
                                const isDeposit = l.message.includes("DEPUNERE ÎN COLATERAL");
                                return (
                                    <li key={l.id} className={cn("break-words", isDeposit ? "text-emerald-300" : l.level === "error" ? "text-red-300" : l.level === "warn" ? "text-amber-300" : "text-muted")}>
                                        <span className="text-faint">{format(new Date(l.createdAt), "dd.MM HH:mm")}</span> · {l.message}
                                    </li>
                                );
                            })}
                        </ul>
                    )
                ) : runs.length === 0 ? (
                    <p className="text-sm text-faint">Nicio rulare încă. Apare după prima rulare a triggerului GitHub (la 30 de minute) sau a cron-ului zilnic.</p>
                ) : (
                    <>
                        {(() => {
                            const ok = runs.filter((r) => r.status === "ok").length;
                            const warn = runs.filter((r) => r.status === "warn").length;
                            const err = runs.filter((r) => r.status === "error").length;
                            const pct = (ok / runs.length) * 100;
                            return (
                                <p className="text-xs text-muted mb-3">
                                    Succes în ultimele {runs.length} rulări: <span className={cn("font-medium", pct >= 95 ? "text-emerald-300" : pct >= 80 ? "text-amber-300" : "text-red-300")}>{pct.toFixed(pct === 100 || pct === 0 ? 0 : 1)}%</span>
                                    <span className="text-faint"> · {ok} reușite{warn ? `, ${warn} cu avertisment` : ""}{err ? `, ${err} cu eroare` : ""}</span>
                                </p>
                            );
                        })()}
                    <ul className="text-xs space-y-1.5 max-h-96 overflow-y-auto">
                        {runs.map((r) => (
                            <li key={r.id} className={cn("break-words", r.status === "error" ? "text-red-300" : r.status === "warn" ? "text-amber-300" : "text-muted")}>
                                {(() => {
                                    const m = (r.message ?? "ok").match(/^\[(automat|github|cloudflare|cronjob|manual|extern)\] (.*)$/s);
                                    const how = r.kind === "DAILY" ? "zilnic" : m ? (m[1] === "automat" ? "github" : m[1] === "cronjob" ? "cron-job.org" : m[1]) : "sync";
                                    const what = r.kind === "BOTS" ? "ordine boți" : r.kind === "SYNC" ? "plan scădere" : "";
                                    return (
                                        <>
                                            <span className="text-faint">{format(new Date(r.at), "dd.MM HH:mm")}</span> ·{" "}
                                            <span className={cn("rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide", how === "manual" ? "bg-sky-500/15 text-sky-300" : how === "github" ? "bg-emerald-500/15 text-emerald-300" : how === "cloudflare" ? "bg-orange-500/15 text-orange-300" : how === "cron-job.org" ? "bg-violet-500/15 text-violet-300" : "bg-white/10 text-faint")}>{how}</span> · {what && <span className="text-faint">{what} · </span>}{m ? m[2] : r.message ?? "ok"}
                                        </>
                                    );
                                })()}
                            </li>
                        ))}
                    </ul>
                    </>
                )}
            </Card>

            {plans.length > 0 && (
                <div className="space-y-4">
                    <h2 className="text-sm font-medium text-foreground">Planuri ({plans.length})</h2>
                    {plans.map((v) => (
                        <PlanCard key={v.plan.id} view={v} priceNow={priceNow} isAdmin={isAdmin} depositConfigured={depositConfigured} onOpenChart={() => { setFocusId(v.plan.id); setExpanded(true); }} />
                    ))}
                </div>
            )}
        </div>
    );
}
