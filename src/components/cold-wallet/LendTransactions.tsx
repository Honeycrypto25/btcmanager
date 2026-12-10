"use client";

import React, { useMemo, useState } from "react";
import { BarGrad, LABEL_STYLE } from "@/components/ui/chart-gradients";
import { Bar, CartesianGrid, ComposedChart, LabelList, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, ExternalLink, HelpCircle, XCircle } from "lucide-react";
import type { ChainOnlyTx, ChainScan, ChainState } from "@/lib/solana/lend-onchain";
import { Card, cn } from "@/components/ui/core";
import type { LendAction, LendOverview, LendPositionFull } from "@/lib/solana/jupiter-lend";
import { tokenSmall, usdSmall } from "@/components/cold-wallet/LendCharts";

const PAGE = 12;

const TYPE_LABEL: Record<string, string> = {
    deposit: "Depunere",
    borrow: "Împrumut",
    payback: "Rambursare",
    withdraw: "Retragere",
    multiply: "Multiply",
    unwind: "Unwind",
};
const TYPE_TONE: Record<string, string> = {
    deposit: "bg-emerald-400/10 text-emerald-300",
    borrow: "bg-amber-400/10 text-amber-300",
    payback: "bg-sky-400/10 text-sky-300",
    withdraw: "bg-rose-400/10 text-rose-300",
};

// Fixed zone so server render and browser agree (no hydration mismatch).
const fmtDate = (iso: string) =>
    new Date(iso).toLocaleString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/London" });
const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("ro-RO", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/London" });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/London" });
const shortSig = (s: string) => (s.length > 12 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s);

type Row = LendAction & { pos: LendPositionFull };

const csvCell = (v: string | number) => {
    const t = String(v);
    return /[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/** All rows of the current filter as a CSV (UTC dates, token units and USD at the time of each transaction). */
function downloadCsv(rows: Row[]) {
    const head = ["data_utc", "tip", "pozitie", "status", "colateral_intrat", "colateral_iesit", "datorie_intrata", "datorie_iesita", "colateral_intrat_usd", "colateral_iesit_usd", "datorie_intrata_usd", "datorie_iesita_usd", "semnatura"];
    const lines = rows.map((r) =>
        [
            new Date(r.at).toISOString(),
            r.type,
            `${r.pos.collateral.symbol}/${r.pos.debt.symbol} #${r.pos.id}`,
            r.status,
            r.collateralIn,
            r.collateralOut,
            r.debtIn,
            r.debtOut,
            r.collateralInUsd,
            r.collateralOutUsd,
            r.debtInUsd,
            r.debtOutUsd,
            r.signature,
        ]
            .map(csvCell)
            .join(",")
    );
    const blob = new Blob(["\uFEFF" + [head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `imprumuturi-tranzactii-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

/** A deposit that came from the bot's monthly sweep (Solana → "Retrageri lunare" with target Împrumut). */
export interface SweepDeposit {
    manual: boolean;
    amountSol: number;
    at: string;
}

/** SOL amount for the sweep chart: up to 2 decimals, no trailing zeros (tiny test amounts keep 3 so they don't show as 0). */
const solShort = (v: number, sym = "SOL") => {
    const t = Number(v.toFixed(2));
    return `${t > 0 || v === 0 ? t : Number(v.toFixed(3))} ${sym}`;
};

/** A loan payment that was started from the platform (loans page → "Plătește din împrumut"). */
export interface PlatformRepay {
    amountUsdc: number;
}

const GREEN = "#52c98a";
const AMBER = "#e8bc70";
const GRID = "rgba(255,255,255,0.06)";
const AXIS = "rgba(255,255,255,0.3)";

/** Two-place confirmation: Fluid's history (where the row comes from) and the Solana chain (asked directly). */
function Confirm({ chain }: { chain: ChainState | undefined }) {
    const onChain = chain === "finalized" || chain === "confirmed" || chain === "processed";
    const tone = (ok: boolean | null) => (ok === null ? "text-faint" : ok ? "text-emerald-300" : "text-rose-300");
    return (
        <span className="inline-flex items-center gap-2 whitespace-nowrap text-[11px]">
            <span className={cn("inline-flex items-center gap-0.5", tone(true))} title="Apare în istoricul Fluid (sursa acestei pagini)">
                <CheckCircle2 className="h-3.5 w-3.5" /> Fluid
            </span>
            <span
                className={cn("inline-flex items-center gap-0.5", tone(chain === undefined || chain === "unknown" ? null : onChain))}
                title={chain === "failed" ? "Tranzacția a eșuat pe lanț" : onChain ? `Confirmată pe lanț (${chain})` : "Nu am putut verifica pe lanț"}
            >
                {onChain ? <CheckCircle2 className="h-3.5 w-3.5" /> : chain === "failed" ? <XCircle className="h-3.5 w-3.5" /> : <HelpCircle className="h-3.5 w-3.5" />} Lanț
            </span>
        </span>
    );
}

export function LendTransactions({
    lend,
    sweeps = {},
    repays = {},
    initialSweepOnly = false,
    highlightSig,
    chain = {},
    chainOnly = [],
    chainScanned = [],
}: {
    lend: LendOverview;
    sweeps?: Record<string, SweepDeposit>;
    repays?: Record<string, PlatformRepay>;
    initialSweepOnly?: boolean;
    highlightSig?: string;
    chain?: Record<string, ChainState>;
    chainOnly?: ChainOnlyTx[];
    chainScanned?: ChainScan["wallets"];
}) {
    const [type, setType] = useState<string>("all");
    const [sweepOnly, setSweepOnly] = useState(initialSweepOnly);
    const [repayOnly, setRepayOnly] = useState(false);
    const [page, setPageRaw] = useState(1);
    const [touchedPage, setTouchedPage] = useState(false);
    const setPage = (n: number) => {
        setTouchedPage(true);
        setPageRaw(n);
    };

    const rows: Row[] = useMemo(
        () => lend.positions.flatMap((p) => (p.actions ?? []).map((a) => ({ ...a, pos: p }))).sort((a, b) => (a.at < b.at ? 1 : -1)),
        [lend.positions]
    );
    const types = useMemo(() => Array.from(new Set(rows.map((r) => r.type))), [rows]);
    const isSweep = (r: Row) => Boolean(sweeps[r.signature]);
    const sweepRows = useMemo(() => rows.filter(isSweep), [rows, sweeps]); // eslint-disable-line react-hooks/exhaustive-deps
    const isRepay = (r: Row) => Boolean(repays[r.signature]);
    const repayCount = rows.filter(isRepay).length;
    const filtered = rows.filter((r) => (type === "all" || r.type === type) && (!sweepOnly || isSweep(r)) && (!repayOnly || isRepay(r)));
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    // Opened from the sweep history with ?tx=…: jump to the page that holds that transaction.
    const hiIndex = highlightSig ? filtered.findIndex((r) => r.signature === highlightSig) : -1;
    const cur = Math.min(page === 1 && hiIndex >= 0 && !touchedPage ? Math.floor(hiIndex / PAGE) + 1 : page, pages);
    const shown = filtered.slice((cur - 1) * PAGE, cur * PAGE);

    // Chart of ONLY the deposits that came from the monthly sweep: SOL per deposit + running total.
    const sweepChart = useMemo(() => {
        let run = 0;
        return [...sweepRows]
            .sort((a, b) => (a.at < b.at ? -1 : 1))
            .map((r) => {
                run += r.collateralIn - r.collateralOut;
                return { label: fmtDay(r.at), sol: r.collateralIn, total: run, usd: r.collateralInUsd, manual: sweeps[r.signature]?.manual ?? false };
            });
    }, [sweepRows, sweeps]);

    const ok = rows.filter((r) => r.status === "success");
    const sum = (f: (r: Row) => number) => ok.reduce((s, r) => s + f(r), 0);
    const first = lend.positions[0];
    const colSym = first?.collateral.symbol ?? "";
    const debtSym = first?.debt.symbol ?? "";

    if (!lend.configured) {
        return (
            <Card>
                <p className="text-sm text-muted">
                    Setează <code>JUPITER_LEND_WALLETS</code> în Vercel cu adresa care deține poziția.
                </p>
            </Card>
        );
    }
    if (lend.error) {
        return (
            <Card>
                <p className="text-sm text-red-300">Nu am putut citi pozițiile: {lend.error}</p>
            </Card>
        );
    }
    if (lend.historyError) {
        return (
            <Card>
                <p className="text-sm text-red-300">Nu am putut citi istoricul tranzacțiilor: {lend.historyError}</p>
            </Card>
        );
    }
    if (rows.length === 0) {
        return (
            <Card>
                <p className="text-sm text-muted">Nicio tranzacție găsită pentru pozițiile deschise.</p>
            </Card>
        );
    }

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                <Kpi label="Tranzacții" value={String(ok.length)} note={rows.length !== ok.length ? `${rows.length - ok.length} eșuate` : "toate reușite"} />
                <Kpi
                    label="Total depus"
                    value={tokenSmall(sum((r) => r.collateralIn - r.collateralOut), colSym)}
                    note={`${usdSmall(sum((r) => r.collateralInUsd - r.collateralOutUsd))} la momentul depunerilor`}
                />
                <Kpi
                    label="Total împrumutat"
                    value={tokenSmall(sum((r) => r.debtIn - r.debtOut), debtSym)}
                    note={`${usdSmall(sum((r) => r.debtInUsd - r.debtOutUsd))} la momentul împrumuturilor`}
                />
                <Kpi label="Prima tranzacție" value={fmtDay(rows[rows.length - 1].at)} note={fmtTime(rows[rows.length - 1].at)} />
            </div>

            <Card className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="font-display text-base font-medium text-foreground">Depuneri din retragerea lunară (ziua 2)</h2>
                    {sweepChart.length > 0 && (
                        <p className="text-xs text-muted">
                            {sweepChart.length} {sweepChart.length === 1 ? "depunere" : "depuneri"} · total {solShort(sweepChart[sweepChart.length - 1].total, colSym)}
                        </p>
                    )}
                </div>
                {sweepChart.length === 0 ? (
                    <p className="text-sm text-muted">
                        Încă nicio depunere din retragerea lunară. Apare aici după prima retragere cu ținta „Împrumut Jupiter Lend” (setată în pagina Solana, la Retragere lunară).
                    </p>
                ) : (
                    <ResponsiveContainer width="100%" height={220}>
                        <ComposedChart data={sweepChart} margin={{ top: 22, right: 8, left: 0, bottom: 0 }} barCategoryGap="26%">
                            <defs><BarGrad id="lt-green" color={GREEN} /></defs>
                            <CartesianGrid stroke={GRID} vertical={false} />
                            <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke={AXIS} tickLine={false} />
                            <YAxis tick={{ fontSize: 11 }} stroke={AXIS} tickLine={false} axisLine={false} width={56} tickFormatter={(v) => String(Number(Number(v).toFixed(3)))} />
                            <Tooltip
                                cursor={{ fill: "rgba(255,255,255,0.04)" }}
                                content={({ active, payload }) => {
                                    const r = active ? (payload?.[0]?.payload as (typeof sweepChart)[number] | undefined) : undefined;
                                    if (!r) return null;
                                    return (
                                        <div className="rounded-lg border border-white/10 bg-[#111] px-3 py-2 text-xs">
                                            <p className="mb-1 text-foreground">
                                                {r.label} · {r.manual ? "manual" : "automat"}
                                            </p>
                                            <p style={{ color: GREEN }}>Depus: {solShort(r.sol, colSym)}</p>
                                            <p className="text-muted">≈ {usdSmall(r.usd)} la momentul depunerii</p>
                                            <p style={{ color: AMBER }}>Total din retrageri: {solShort(r.total, colSym)}</p>
                                        </div>
                                    );
                                }}
                            />
                            <Bar dataKey="sol" name="Depus" fill="url(#lt-green)" radius={[6, 6, 0, 0]} maxBarSize={64}>
                                <LabelList dataKey="sol" position="top" formatter={(v) => String(Number(Number(v).toFixed(3)))} style={LABEL_STYLE} />
                            </Bar>
                            <Line type="monotone" dataKey="total" name="Total" stroke={AMBER} strokeWidth={2} dot={{ r: 3 }} />
                        </ComposedChart>
                    </ResponsiveContainer>
                )}
            </Card>

            <Card className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <h2 className="font-display text-base font-medium text-foreground">Istoric · {filtered.length} tranzacții</h2>
                        <button
                            type="button"
                            onClick={() => downloadCsv(filtered)}
                            disabled={filtered.length === 0}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-xs text-muted transition-colors hover:text-foreground disabled:opacity-40"
                        >
                            <Download className="h-3 w-3" /> CSV
                        </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtru tip">
                        {["all", ...types].map((t) => (
                            <button
                                key={t}
                                type="button"
                                aria-pressed={type === t}
                                onClick={() => {
                                    setType(t);
                                    setPage(1);
                                }}
                                className={cn(
                                    "min-h-[32px] rounded-full border px-3 text-xs transition-colors",
                                    type === t ? "border-primary/50 bg-primary/10 text-foreground" : "border-white/10 bg-white/[0.03] text-muted hover:border-white/20"
                                )}
                            >
                                {t === "all" ? "Toate" : TYPE_LABEL[t] ?? t}
                            </button>
                        ))}
                        <button
                            type="button"
                            aria-pressed={sweepOnly}
                            onClick={() => {
                                setSweepOnly(!sweepOnly);
                                setPageRaw(1);
                                setTouchedPage(true);
                            }}
                            className={cn(
                                "min-h-[32px] rounded-full border px-3 text-xs transition-colors",
                                sweepOnly ? "border-amber-400/50 bg-amber-400/10 text-amber-200" : "border-white/10 bg-white/[0.03] text-muted hover:border-white/20"
                            )}
                        >
                            Din retragerea lunară ({sweepRows.length})
                        </button>
                        <button
                            type="button"
                            aria-pressed={repayOnly}
                            onClick={() => {
                                setRepayOnly(!repayOnly);
                                setPageRaw(1);
                                setTouchedPage(true);
                            }}
                            className={cn(
                                "min-h-[32px] rounded-full border px-3 text-xs transition-colors",
                                repayOnly ? "border-sky-400/50 bg-sky-400/10 text-sky-200" : "border-white/10 bg-white/[0.03] text-muted hover:border-white/20"
                            )}
                        >
                            Plătite din platformă ({repayCount})
                        </button>
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[860px] text-left text-sm">
                        <thead>
                            <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-faint">
                                <th className="py-2 pr-4 font-medium">Data</th>
                                <th className="py-2 pr-4 font-medium">Tip</th>
                                <th className="py-2 pr-4 font-medium">Poziție</th>
                                <th className="py-2 pr-4 text-right font-medium">Colateral ({colSym || "SOL"})</th>
                                <th className="py-2 pr-4 text-right font-medium">Împrumutat ({debtSym || "USDC"})</th>
                                <th className="py-2 pr-4 text-right font-medium">Rambursat ({debtSym || "USDC"})</th>
                                <th className="py-2 pr-4 text-right font-medium">Valoare la momentul tx</th>
                                <th className="py-2 pr-4 font-medium">Status</th>
                                <th className="py-2 pr-4 font-medium">Confirmată în</th>
                                <th className="py-2 font-medium">Tx</th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((r) => (
                                <tr key={`${r.pos.id}-${r.id}`} className={cn("border-b border-white/[0.04] last:border-0", r.signature === highlightSig && "bg-amber-400/[0.07]")}>
                                    <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs text-muted">{fmtDate(r.at)}</td>
                                    <td className="py-2.5 pr-4">
                                        <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-xs", TYPE_TONE[r.type] ?? "bg-white/[0.06] text-muted")}>{TYPE_LABEL[r.type] ?? r.type}</span>
                                        {sweeps[r.signature] && (
                                            <span className="ml-1.5 inline-block whitespace-nowrap rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200">
                                                din retragerea lunară{sweeps[r.signature].manual ? " (manual)" : ""}
                                            </span>
                                        )}
                                        {repays[r.signature] && (
                                            <span className="ml-1.5 inline-block whitespace-nowrap rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[11px] text-sky-200">plătit din platformă</span>
                                        )}
                                    </td>
                                    <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-muted">
                                        {r.pos.collateral.symbol}/{r.pos.debt.symbol} #{r.pos.id}
                                    </td>
                                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs">{flow(r.collateralIn, r.collateralOut, r.pos.collateral.symbol)}</td>
                                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs">{borrowed(r) > 0 ? <span className="text-amber-300">{tokenSmall(borrowed(r), r.pos.debt.symbol)}</span> : <span className="text-faint">—</span>}</td>
                                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs">{repaid(r) > 0 ? <span className="text-sky-300">−{tokenSmall(repaid(r), r.pos.debt.symbol)}</span> : <span className="text-faint">—</span>}</td>
                                    <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs text-foreground">
                                        {usdSmall(r.collateralInUsd + r.collateralOutUsd + r.debtInUsd + r.debtOutUsd)}
                                    </td>
                                    <td className="py-2.5 pr-4">
                                        <span className={cn("text-xs", r.status === "success" ? "text-emerald-300" : "text-amber-300")}>{r.status === "success" ? "Reușită" : r.status}</span>
                                    </td>
                                    <td className="py-2.5 pr-4">
                                        <Confirm chain={chain[r.signature]} />
                                    </td>
                                    <td className="py-2.5">
                                        <a
                                            href={`https://solscan.io/tx/${r.signature}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 font-mono text-xs text-primary-strong hover:underline"
                                        >
                                            {shortSig(r.signature)} <ExternalLink className="h-3 w-3" />
                                        </a>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {pages > 1 && (
                    <div className="flex items-center justify-between text-xs text-muted">
                        <span>
                            Pagina {cur} din {pages}
                        </span>
                        <div className="flex gap-1">
                            <button type="button" disabled={cur <= 1} onClick={() => setPage(cur - 1)} className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30" aria-label="Pagina anterioară">
                                <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button type="button" disabled={cur >= pages} onClick={() => setPage(cur + 1)} className="rounded-lg border border-white/10 p-1.5 disabled:opacity-30" aria-label="Pagina următoare">
                                <ChevronRight className="h-4 w-4" />
                            </button>
                        </div>
                    </div>
                )}
                <p className="text-[11px] text-faint">
                    Sursa: API-ul public Fluid, același pe care îl citește tab-ul „History” din Jupiter Lend. Nu include lichidări. „Lanț” = confirmarea cerută direct nodului Solana.
                </p>
            </Card>

            {chainOnly.length === 0 && chainScanned.length > 0 && (
                <p className="px-1 text-[11px] text-faint">
                    Verificare pe lanț: niciun transfer nou în afara istoricului Fluid. Wallet-uri scanate:{" "}
                    {chainScanned.map((w) => `${shortSig(w.wallet)} (${w.error ? `eroare: ${w.error}` : `${w.seen} tranzacții citite`})`).join(" · ")}
                </p>
            )}
            {chainOnly.length > 0 && (
                <Card className="space-y-3">
                    <div>
                        <h2 className="font-display text-base font-medium text-foreground">Pe lanț, încă lipsă din istoricul Fluid · {chainOnly.length}</h2>
                        <p className="text-xs text-muted">
                            Tranzacții recente ale wallet-ului, citite direct de pe Solana, care nu apar (încă) în lista Fluid. Pot include și transferuri obișnuite, nu doar operații Lend; vezi suma pe care o schimbă în wallet.
                        </p>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[640px] text-left text-sm">
                            <thead>
                                <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-faint">
                                    <th className="py-2 pr-4 font-medium">Data</th>
                                    <th className="py-2 pr-4 text-right font-medium">SOL în wallet</th>
                                    <th className="py-2 pr-4 text-right font-medium">USDC în wallet</th>
                                    <th className="py-2 pr-4 font-medium">Confirmată în</th>
                                    <th className="py-2 font-medium">Tx</th>
                                </tr>
                            </thead>
                            <tbody>
                                {chainOnly.map((t) => (
                                    <tr key={t.signature} className="border-b border-white/[0.04] last:border-0">
                                        <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs text-muted">{fmtDate(t.at)}</td>
                                        <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs">{Math.abs(t.solDelta) < 0.000001 ? <span className="text-faint">—</span> : `${t.solDelta > 0 ? "+" : "−"}${Math.abs(t.solDelta).toFixed(4)}`}</td>
                                        <td className="whitespace-nowrap py-2.5 pr-4 text-right font-mono text-xs">{Math.abs(t.usdcDelta) < 0.0001 ? <span className="text-faint">—</span> : `${t.usdcDelta > 0 ? "+" : "−"}${Math.abs(t.usdcDelta).toFixed(2)}`}</td>
                                        <td className="py-2.5 pr-4">
                                            <span className="inline-flex items-center gap-2 whitespace-nowrap text-[11px]">
                                                <span className="inline-flex items-center gap-0.5 text-rose-300" title="Nu apare în istoricul Fluid">
                                                    <XCircle className="h-3.5 w-3.5" /> Fluid
                                                </span>
                                                <span className={cn("inline-flex items-center gap-0.5", t.failed ? "text-rose-300" : "text-emerald-300")} title={t.failed ? "Eșuată pe lanț" : "Confirmată pe lanț"}>
                                                    {t.failed ? <XCircle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Lanț
                                                </span>
                                            </span>
                                        </td>
                                        <td className="py-2.5">
                                            <a href={`https://solscan.io/tx/${t.signature}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-primary-strong hover:underline">
                                                {shortSig(t.signature)} <ExternalLink className="h-3 w-3" />
                                            </a>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}
        </div>
    );
}

/** +x when put in, −x when taken out, — when untouched. */
// Fluid reports a payback as a NEGATIVE debt amount (debtIn < 0), a borrow as a positive one.
const borrowed = (r: LendAction) => Math.max(0, r.debtIn);
const repaid = (r: LendAction) => Math.max(0, -r.debtIn) + Math.max(0, r.debtOut);

function flow(inAmt: number, outAmt: number, sym: string) {
    if (inAmt > 0 && outAmt > 0) return `${tokenSmall(inAmt - outAmt, sym)}`;
    if (inAmt > 0) return <span className="text-emerald-300">+{tokenSmall(inAmt, sym)}</span>;
    if (outAmt > 0) return <span className="text-rose-300">−{tokenSmall(outAmt, sym)}</span>;
    return <span className="text-faint">—</span>;
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
    return (
        <Card className="space-y-1 p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-faint">{label}</p>
            <p className="font-mono text-lg font-medium text-foreground">{value}</p>
            <p className="text-xs text-muted">{note}</p>
        </Card>
    );
}
