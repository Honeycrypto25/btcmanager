"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
    ComposedChart,
    Bar,
    BarChart,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    Legend,
    ResponsiveContainer,
} from "recharts";
import { format, formatDistanceToNow } from "date-fns";
import { ArrowLeft, Sparkles, Filter, RefreshCw } from "lucide-react";
import { Card, Button, cn } from "@/components/ui/core";
import { PriceRangeCard } from "@/components/ui/PriceRangeCard";
import { SortTh, useSort } from "@/components/ui/SortableTh";
import { LotPriceChart } from "@/components/ui/LotPriceChart";
import { BotUptimeCard, type BotUptimeDTO } from "@/components/ui/BotUptimeCard";
import { fmtLotDate, fmtLotDays, lotTiming } from "@/lib/lot-timing";
import { ProfitHeatmap, type HeatLot } from "@/components/ui/ProfitHeatmap";
import { formatUsd, formatUsdFee, formatPrice, statusMeta, PENDING_STATUSES, FINAL_STATUSES, type LotDTO, type SweepDTO } from "./shared";
import { reconcileEvaOrdersNow, migrateEvaLotToV2Action, migrateStuckEvaLotsToV2Action, diagnoseEvaV2Action, setEvaV2SlippageAction, recreateEvaV2OrderAction } from "@/app/actions/eva";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { LotStatusFilter, useLotStatusFilter } from "@/components/ui/LotStatusFilter";
import { MonthlyOrdersChart } from "@/components/ui/MonthlyOrdersChart";
import { Last30Stats } from "@/components/ui/Last30Stats";
import { NearestOrdersCards } from "@/components/ui/NearestOrdersCards";

const STATUS_LABEL_MAP: Record<string, string> = Object.fromEntries(Object.entries(statusMeta).map(([k, v]) => [k, v.label]));

const PAGE_SIZE = 10;

const STATUS_FILTER_OPTIONS = [
    { value: "PENDING_SELL_ORDER", label: "Ordin în curs" },
    { value: "OPEN", label: "Ordin activ" },
    { value: "FILLED", label: "Vândut" },
    { value: "CANCELLED", label: "Anulat" },
] as const;

export interface FuelStatus {
    usdcBalance: number;
    buyAmountUsd: number;
    intervalHours: number;
    daysRemaining: number;
    projected: { label: string; usdc: number }[];
}

export function EvaStatsClient({
    lots: allLots,
    evaPriceUsd,
    sweeps,
    fuelStatus,
    uptime,
}: {
    lots: LotDTO[];
    stats: unknown; // kept out of use below — everything is recomputed from the (filterable) lot list instead, so the numbers on this page always match what's filtered in.
    evaPriceUsd: number | null;
    sweeps: SweepDTO[];
    fuelStatus: FuelStatus | { error: string };
    uptime?: BotUptimeDTO;
}) {
    const isAdmin = useIsAdmin();
    const [statusFilter, setStatusFilter] = useState<Set<string>>(new Set());
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");
    const [checking, setChecking] = useState(false);
    const [checkMessage, setCheckMessage] = useState<string | null>(null);
    const [checkError, setCheckError] = useState<string | null>(null);

    const [diagnosing, setDiagnosing] = useState(false);
    const [diagnosis, setDiagnosis] = useState<string[] | null>(null);

    async function handleDiagnose() {
        setDiagnosing(true);
        setDiagnosis(null);
        try {
            const r = await diagnoseEvaV2Action();
            setDiagnosis(r.lines);
        } catch (err) {
            setDiagnosis([err instanceof Error ? err.message : "Diagnosticul a eșuat."]);
        } finally {
            setDiagnosing(false);
        }
    }

    const [nowMs] = useState(() => Date.now()); // fixed at mount — keeps render pure
    const [migrating, setMigrating] = useState(false);
    const [migrateMessage, setMigrateMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const stuckCount = evaPriceUsd
        ? allLots.filter((l) => l.status === "OPEN" && l.triggerVersion !== 2 && l.targetPriceUsd && Number(l.targetPriceUsd) <= evaPriceUsd).length
        : 0;

    async function handleMigrateStuck() {
        if (!window.confirm(`Anulez ${stuckCount} ordine V1 blocate și le recreez pe V2 cu aceleași ținte? Se face pe rând; se oprește la prima eroare.`)) return;
        setMigrating(true);
        setMigrateMessage(null);
        try {
            const r = await migrateStuckEvaLotsToV2Action();
            setMigrateMessage({ ok: r.ok, text: r.message });
        } catch (err) {
            setMigrateMessage({ ok: false, text: err instanceof Error ? err.message : "Migrarea a eșuat." });
        } finally {
            setMigrating(false);
        }
    }

    async function handleCheckNow() {
        setChecking(true);
        setCheckMessage(null);
        setCheckError(null);
        try {
            const result = await reconcileEvaOrdersNow();
            const parts = [`${result.checked} verificate`];
            if (result.filled > 0) parts.push(`${result.filled} vândute`);
            if (result.cancelled > 0) parts.push(`${result.cancelled} anulate`);
            setCheckMessage(result.checked === 0 ? "Niciun ordin activ de verificat." : parts.join(", "));
        } catch (err) {
            setCheckError(err instanceof Error ? err.message : "Verificarea a eșuat.");
        } finally {
            setChecking(false);
        }
    }

    const lots = useMemo(() => {
        return allLots.filter((lot) => {
            if (statusFilter.size > 0 && !statusFilter.has(lot.status)) return false;
            const boughtAt = new Date(lot.boughtAt).getTime();
            if (dateFrom && boughtAt < new Date(dateFrom).getTime()) return false;
            if (dateTo && boughtAt > new Date(dateTo).getTime() + 24 * 60 * 60 * 1000 - 1) return false;
            return true;
        });
    }, [allLots, statusFilter, dateTo, dateFrom]);

    const stats = useMemo(() => {
        let totalInvestedUsd = 0;
        let totalRealizedProceedsUsd = 0;
        let totalRealizedPnlUsd = 0;
        let totalFeesUsd = 0;
        let evaHeld = 0;
        let openOrders = 0;
        for (const lot of lots) {
            if (lot.status === "FAILED") continue;
            totalInvestedUsd += Number(lot.buyAmountUsd);
            totalFeesUsd += Number(lot.buyFeeUsd);
            evaHeld += Number(lot.evaRemaining);
            if (lot.status === "OPEN") openOrders++;
            if (lot.status === "FILLED") {
                totalRealizedProceedsUsd += Number(lot.sellProceedsUsd ?? 0);
                totalRealizedPnlUsd += Number(lot.realizedPnlUsd ?? 0);
                totalFeesUsd += Number(lot.sellFeeUsd ?? 0);
            }
        }
        return { totalInvestedUsd, totalRealizedProceedsUsd, totalRealizedPnlUsd, totalFeesUsd, evaHeld, openOrders };
    }, [lots]);

    const chartData = useMemo(() => {
        const sorted = [...lots].sort((a, b) => new Date(a.boughtAt).getTime() - new Date(b.boughtAt).getTime());
        const rows: { date: string; buyPrice: number; targetPrice: number | null; invested: number; realized: number }[] = [];
        sorted.reduce(
            (acc, lot) => {
                const invested = acc.invested + Number(lot.buyAmountUsd);
                const realized = acc.realized + (lot.status === "FILLED" ? Number(lot.sellProceedsUsd ?? 0) : 0);
                rows.push({
                    date: format(new Date(lot.boughtAt), "d MMM"),
                    buyPrice: Number(lot.buyPriceUsd),
                    targetPrice: lot.targetPriceUsd ? Number(lot.targetPriceUsd) : null,
                    invested: Math.round(invested * 100) / 100,
                    realized: Math.round(realized * 100) / 100,
                });
                return { invested, realized };
            },
            { invested: 0, realized: 0 }
        );
        return rows;
    }, [lots]);

    // Just the currently-active limit sell orders — deliberately NOT built
    // from the (filterable/date-ranged) `lots` above, and deliberately not
    // accumulating history: this chart exists to answer "what am I exposed
    // to right now", so a lot drops off the moment it's filled or
    // cancelled rather than lingering as a flat historical line.
    const openLotsChartData = useMemo(() => {
        return allLots
            .filter((lot) => lot.status === "OPEN")
            .sort((a, b) => new Date(a.boughtAt).getTime() - new Date(b.boughtAt).getTime())
            .map((lot) => ({
                date: format(new Date(lot.boughtAt), "d MMM"),
                buyPrice: Number(lot.buyPriceUsd),
                targetPrice: lot.targetPriceUsd ? Number(lot.targetPriceUsd) : null,
            }));
    }, [allLots]);

    // Open sell targets for the profit heatmap: profit taken when each order fills = planned slice × (target − buy).
    const heatLots = useMemo<HeatLot[]>(() => {
        const out: HeatLot[] = [];
        for (const lot of allLots) {
            if (lot.status !== "OPEN" || !lot.targetPriceUsd) continue;
            const buy = Number(lot.buyPriceUsd);
            const target = Number(lot.targetPriceUsd);
            const qty = Number(lot.sellAmountEvaPlanned ?? lot.evaRemaining);
            const profit = qty * (target - buy);
            if (!(buy > 0) || !(target > 0) || !Number.isFinite(profit)) continue;
            out.push({ t: new Date(lot.boughtAt).getTime(), buyPrice: buy, targetPrice: target, profitUsd: profit });
        }
        return out;
    }, [allLots]);

    // Fixed trailing 14-month window, independent of the filter bar above, and
    // counting only finalized cycles (FILLED / CANCELLED / FAILED) — a pending
    // lot's sell hasn't happened yet, so how much EVA ultimately stays
    // "accumulated" vs. gets sold for profit isn't known until it resolves.
    const monthlyData = useMemo(() => {
        const now = new Date();
        const months: { key: string; label: string }[] = [];
        for (let i = 13; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            months.push({ key: format(d, "yyyy-MM"), label: format(d, "MMM yyyy") });
        }

        const byMonth = new Map<string, number>();
        for (const lot of allLots) {
            if (!FINAL_STATUSES.has(lot.status)) continue;
            const key = format(new Date(lot.boughtAt), "yyyy-MM");
            byMonth.set(key, (byMonth.get(key) ?? 0) + Number(lot.evaRemaining));
        }

        return months.map(({ key, label }) => ({
            month: label,
            eva: Math.round((byMonth.get(key) ?? 0) * 10000) / 10000,
        }));
    }, [allLots]);

    // How long each finalized sell order actually took to fill, grouped by its
    // take-profit percent (reconstructed per-lot from targetPriceUsd/buyPriceUsd
    // rather than read from current settings, since that % can change over time
    // while old lots keep whatever target they were created with). Duration is
    // measured from when the limit order was placed (sellOrderCreatedAt) to when
    // it filled (soldAt) — cancelled/still-pending lots have no fill time and are
    // excluded. Meant to answer "which target % actually executes fastest?"
    // rather than sitting unfilled for a long time.
    const durationByPercentData = useMemo(() => {
        const groups = new Map<string, { totalHours: number; count: number; percent: number }>();
        for (const lot of allLots) {
            if (lot.status !== "FILLED" || !lot.soldAt) continue;
            const buyPrice = Number(lot.buyPriceUsd);
            const targetPrice = lot.targetPriceUsd ? Number(lot.targetPriceUsd) : null;
            if (!targetPrice || buyPrice <= 0) continue;

            const start = new Date(lot.sellOrderCreatedAt ?? lot.boughtAt).getTime();
            const end = new Date(lot.soldAt).getTime();
            const hours = (end - start) / (1000 * 60 * 60);
            if (!Number.isFinite(hours) || hours < 0) continue;

            const percent = Math.round((targetPrice / buyPrice - 1) * 1000) / 10; // one decimal, e.g. 11.1
            const key = `${percent}%`;
            const existing = groups.get(key) ?? { totalHours: 0, count: 0, percent };
            existing.totalHours += hours;
            existing.count += 1;
            groups.set(key, existing);
        }
        return [...groups.entries()]
            .sort(([, a], [, b]) => a.percent - b.percent)
            .map(([label, g]) => ({
                percent: label,
                avgHours: Math.round((g.totalHours / g.count) * 10) / 10,
                count: g.count,
            }));
    }, [allLots]);

    // Same fixed trailing 14-month window as monthlyData above, but for
    // EVA actually sent out to the sweep destination — only SUCCESS rows
    // count (a FAILED attempt moved nothing).
    const monthlySweepData = useMemo(() => {
        const now = new Date();
        const months: { key: string; label: string }[] = [];
        for (let i = 13; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            months.push({ key: format(d, "yyyy-MM"), label: format(d, "MMM yyyy") });
        }

        const byMonth = new Map<string, number>();
        for (const sweep of sweeps) {
            if (sweep.status !== "SUCCESS") continue;
            const key = format(new Date(sweep.createdAt), "yyyy-MM");
            byMonth.set(key, (byMonth.get(key) ?? 0) + Number(sweep.amountEva));
        }

        return months.map(({ key, label }) => ({
            month: label,
            eva: Math.round((byMonth.get(key) ?? 0) * 10000) / 10000,
        }));
    }, [sweeps]);

    const pendingLots = lots.filter((l) => PENDING_STATUSES.has(l.status));
    const finalLots = lots.filter((l) => FINAL_STATUSES.has(l.status));

    function toggleStatus(value: string) {
        setStatusFilter((prev) => {
            const next = new Set(prev);
            if (next.has(value)) next.delete(value);
            else next.add(value);
            return next;
        });
    }

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-3">
                <Link href="/solana/eva">
                    <Button variant="ghost" size="icon" aria-label="Înapoi">
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                </Link>
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
                    <Sparkles className="h-5 w-5" />
                </div>
                <div>
                    <h1 className="font-display text-xl font-medium text-foreground">Eva — Statistici</h1>
                    <p className="text-sm text-muted">
                        {evaPriceUsd ? `Preț curent: ${formatPrice(evaPriceUsd)}` : "Preț curent indisponibil momentan"}
                    </p>
                </div>
            </div>

            {/* Filters */}
            <Card className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Filter className="h-4 w-4" /> Filtre
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {STATUS_FILTER_OPTIONS.map((opt) => {
                        const active = statusFilter.has(opt.value);
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                onClick={() => toggleStatus(opt.value)}
                                className={cn(
                                    "rounded-full border px-3 py-1 text-xs transition-colors",
                                    active
                                        ? "border-primary/50 bg-primary/15 text-primary"
                                        : "border-white/10 bg-white/[0.03] text-faint hover:text-muted"
                                )}
                            >
                                {opt.label}
                            </button>
                        );
                    })}
                    {statusFilter.size > 0 && (
                        <button type="button" onClick={() => setStatusFilter(new Set())} className="text-xs text-faint underline decoration-dotted hover:text-muted">
                            Șterge filtrul de status
                        </button>
                    )}
                </div>
                <div className="flex flex-wrap items-end gap-3">
                    <label className="block space-y-1.5">
                        <span className="text-xs text-faint">De la data</span>
                        <input
                            type="date"
                            value={dateFrom}
                            onChange={(e) => setDateFrom(e.target.value)}
                            className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
                        />
                    </label>
                    <label className="block space-y-1.5">
                        <span className="text-xs text-faint">Până la data</span>
                        <input
                            type="date"
                            value={dateTo}
                            onChange={(e) => setDateTo(e.target.value)}
                            className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-foreground outline-none focus:border-primary/50"
                        />
                    </label>
                    {(dateFrom || dateTo) && (
                        <button
                            type="button"
                            onClick={() => {
                                setDateFrom("");
                                setDateTo("");
                            }}
                            className="pb-2.5 text-xs text-faint underline decoration-dotted hover:text-muted"
                        >
                            Șterge intervalul de date
                        </button>
                    )}
                </div>
                {(statusFilter.size > 0 || dateFrom || dateTo) && (
                    <p className="text-xs text-faint">
                        {lots.length} din {allLots.length} loturi corespund filtrelor — toate cardurile, graficele și tabelele de mai jos reflectă doar selecția curentă.
                    </p>
                )}
            </Card>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <StatCard label="Investit total" value={formatUsd(stats.totalInvestedUsd)} />
                <StatCard label="Încasat (vândut)" value={formatUsd(stats.totalRealizedProceedsUsd)} />
                <StatCard
                    label="P&L realizat"
                    value={formatUsd(stats.totalRealizedPnlUsd)}
                    positive={stats.totalRealizedPnlUsd >= 0}
                />
                <StatCard label="Fee-uri totale" value={formatUsdFee(stats.totalFeesUsd)} />
                <StatCard label="EVA deținut" value={`${stats.evaHeld.toFixed(3)} EVA`} />
                <StatCard label="Ordine active" value={String(stats.openOrders)} />
            </div>

            <Last30Stats
                lots={allLots.map((l) => ({
                    status: l.status,
                    boughtAt: l.boughtAt,
                    buyAmountUsd: Number(l.buyAmountUsd),
                    buyPriceUsd: Number(l.buyPriceUsd),
                    buyFeeUsd: Number(l.buyFeeUsd),
                    soldAt: l.soldAt,
                    sellProceedsUsd: Number(l.sellProceedsUsd ?? 0),
                    realizedPnlUsd: Number(l.realizedPnlUsd ?? 0),
                    sellFeeUsd: Number(l.sellFeeUsd ?? 0),
                    targetPrice: l.targetPriceUsd ? Number(l.targetPriceUsd) : null,
                    tokensOnOrder: Number(l.sellAmountEvaPlanned ?? l.evaRemaining),
                }))}
                currentPrice={evaPriceUsd}
                fmtUsd={formatUsd}
                fmtFee={formatUsdFee}
                fmtPrice={formatPrice}
            />

            {evaPriceUsd != null && (
                <NearestOrdersCards
                    title="Ordine apropiate de execuție"
                    fmt={formatPrice}
                    orders={allLots
                        .filter((l) => l.status === "OPEN" && l.targetPriceUsd)
                        .map((l) => {
                            const target = Number(l.targetPriceUsd);
                            const buy = Number(l.buyPriceUsd);
                            const amt = Number(l.sellAmountEvaPlanned ?? l.evaRemaining);
                            const ageDays = Math.floor((nowMs - new Date(l.boughtAt).getTime()) / 86_400_000);
                            return {
                                gap: Math.abs(target / evaPriceUsd - 1),
                                o: {
                                    key: l.id,
                                    size: `${amt.toLocaleString("en-US", { maximumFractionDigits: 3 })} EVA`,
                                    ageLabel: ageDays <= 0 ? "azi" : ageDays === 1 ? "de 1 zi" : `de ${ageDays} zile`,
                                    fromLabel: "Cumpărat la",
                                    from: buy,
                                    target,
                                    current: evaPriceUsd,
                                    lastLabel: "Profit la țintă",
                                    lastValue: formatUsd(amt * (target - buy)),
                                },
                            };
                        })
                        .sort((a, b) => a.gap - b.gap)
                        .slice(0, 3)
                        .map((x) => x.o)}
                />
            )}

            {/* Fuel — how many more buy cycles the current USDC balance can fund */}
            <Card>
                <h2 className="mb-1 text-sm font-medium text-foreground">Combustibil (USDC)</h2>
                {"error" in fuelStatus ? (
                    <p className="text-sm text-muted">{fuelStatus.error}</p>
                ) : fuelStatus.usdcBalance <= 0 ? (
                    <p className="text-sm text-muted">
                        Portofelul botului are 0 USDC — alimentează-l ca DCA-ul să poată continua.
                    </p>
                ) : (
                    <>
                        <p className="mb-4 text-xs text-faint">
                            {formatUsd(fuelStatus.usdcBalance)} USDC în portofel ÷ {formatUsd(fuelStatus.buyAmountUsd)} pe ciclu, la fiecare {fuelStatus.intervalHours}h ≈{" "}
                            <span className="font-medium text-foreground">{Math.floor(fuelStatus.daysRemaining)} zile</span> de cumpărări rămase la ritmul curent.
                        </p>
                        <ResponsiveContainer width="100%" height={220}>
                            <BarChart data={fuelStatus.projected}>
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                                <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                                <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                                <Tooltip
                                    contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                    formatter={(v) => formatUsd(Number(v))}
                                />
                                <Bar dataKey="usdc" name="USDC proiectat" fill="rgba(96,165,250,0.7)" radius={[4, 4, 0, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </>
                )}
            </Card>

            {/* Charts */}
            {uptime && <BotUptimeCard uptime={uptime} />}
            {openLotsChartData.length > 0 && <PriceRangeCard lots={openLotsChartData} currentPrice={evaPriceUsd} fmt={formatPrice} />}
            {heatLots.length > 0 && <ProfitHeatmap lots={heatLots} currentPrice={evaPriceUsd} fmt={formatPrice} fmtUsd={formatUsd} />}

            <LotPriceChart
                lots={allLots.map((l) => ({ t: new Date(l.boughtAt).getTime(), buyPrice: Number(l.buyPriceUsd), targetPrice: l.targetPriceUsd ? Number(l.targetPriceUsd) : null, status: l.status, soldPrice: Number(l.evaSold) > 0 && l.sellProceedsUsd ? Number(l.sellProceedsUsd) / Number(l.evaSold) : null }))}
                currentPrice={evaPriceUsd}
                fmt={formatPrice}
                fmtUsd={formatUsd} 
            />

            {chartData.length > 0 && (
                <Card>
                    <h2 className="mb-4 text-sm font-medium text-foreground">Investit vs. încasat (cumulativ)</h2>
                    <ResponsiveContainer width="100%" height={240}>
                        <ComposedChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <Tooltip
                                contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                formatter={(v) => formatUsd(Number(v))}
                            />
                            <Legend wrapperStyle={{ fontSize: 12 }} />
                            <Bar dataKey="invested" name="Investit cumulativ" fill="rgba(139,92,246,0.5)" />
                            <Bar dataKey="realized" name="Încasat cumulativ" fill="rgba(34,197,94,0.5)" />
                        </ComposedChart>
                    </ResponsiveContainer>
                </Card>
            )}

            <MonthlyOrdersChart lots={lots} symbol="EVA" />

            {monthlyData.length > 0 && (
                <Card>
                    <h2 className="mb-1 text-sm font-medium text-foreground">EVA acumulat pe lună</h2>
                    <p className="mb-4 text-xs text-faint">
                        Ultimele 14 luni, doar cicluri finalizate — EVA rămas efectiv în portofel după vânzare (profitul), nu suma cumpărată. Loturile în așteptare nu sunt incluse încă, fiindcă nu se știe cât EVA rămâne până la finalizarea vânzării.
                    </p>
                    <ResponsiveContainer width="100%" height={240}>
                        <BarChart data={monthlyData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <Tooltip
                                contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                formatter={(v) => `${Number(v).toFixed(3)} EVA`}
                            />
                            <Bar dataKey="eva" name="EVA cumpărat" fill="rgba(214,162,76,0.7)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                    </ResponsiveContainer>
                </Card>
            )}

            <Card>
                <h2 className="mb-1 text-sm font-medium text-foreground">Timp mediu până la execuție, pe procent țintă</h2>
                <p className="mb-4 text-xs text-faint">
                    Doar cicluri finalizate cu vânzare — de la plasarea ordinului limită până la execuție. Ajută să vezi ce procent țintă se execută cel mai repede din istoric (numărul de cicluri per bară contează — o medie din 1-2 cicluri nu e încă relevantă).
                </p>
                {durationByPercentData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={240}>
                        <BarChart data={durationByPercentData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="percent" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" label={{ value: "ore", angle: -90, position: "insideLeft", fontSize: 11, fill: "rgba(255,255,255,0.3)" }} />
                            <Tooltip
                                contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                formatter={(value, name, item) => {
                                    const count = (item?.payload as { count?: number } | undefined)?.count ?? 0;
                                    return [`${Number(value).toFixed(1)} ore (n=${count})`, "Timp mediu"];
                                }}
                            />
                            <Bar dataKey="avgHours" name="Timp mediu" fill="rgba(45,212,191,0.6)" radius={[4, 4, 0, 0]} />
                        </BarChart>
                    </ResponsiveContainer>
                ) : (
                    <p className="text-sm text-muted">
                        Niciun ciclu finalizat încă — graficul se populează automat de îndată ce primul ordin de vânzare se execută.
                    </p>
                )}
            </Card>

            <Card>
                <h2 className="mb-1 text-sm font-medium text-foreground">Trimiteri lunare către portofelul de retragere</h2>
                <p className="mb-4 text-xs text-faint">
                    Ultimele 14 luni, doar retrageri reușite — EVA trimis efectiv peste minimul păstrat în portofelul botului.
                </p>
                <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={monthlySweepData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                        <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                        <Tooltip
                            contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                            formatter={(v) => `${Number(v).toFixed(3)} EVA`}
                        />
                        <Bar dataKey="eva" name="EVA retras" fill="rgba(96,165,250,0.7)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                </ResponsiveContainer>
            </Card>

            {chartData.length === 0 && (
                <Card>
                    <p className="text-sm text-muted">Niciun lot corespunde filtrelor curente — nu sunt suficiente date pentru grafice.</p>
                </Card>
            )}

            {/* One row per cycle — buy leg (always a done, confirmed transaction the
               moment a lot exists) shown together with wherever its sell side currently
               stands, instead of split across separate tables. */}
            <Card className="overflow-x-auto">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-medium text-foreground">Cicluri DCA ({lots.length})</h2>
                    <div className="flex items-center gap-3">
                        {checkMessage && <span className="text-xs text-emerald-300">{checkMessage}</span>}
                        {migrateMessage && (
                            <span className={cn("text-xs", migrateMessage.ok ? "text-emerald-300" : "text-red-300")}>{migrateMessage.text}</span>
                        )}
                        {isAdmin && (
                            <Button variant="outline" size="sm" onClick={handleDiagnose} disabled={diagnosing}>
                                {diagnosing ? "Se verifică…" : "Diagnostic V2"}
                            </Button>
                        )}
                        {isAdmin && stuckCount > 0 && (
                            <Button variant="outline" size="sm" onClick={handleMigrateStuck} disabled={migrating}>
                                {migrating ? "Se mută…" : `Mută ${stuckCount} blocate pe V2`}
                            </Button>
                        )}
                        {checkError && <span className="text-xs text-red-300">{checkError}</span>}
                        {isAdmin && (
                            <Button variant="outline" size="sm" onClick={handleCheckNow} disabled={checking}>
                                <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", checking && "animate-spin")} />
                                {checking ? "Se verifică..." : "Verifică acum"}
                            </Button>
                        )}
                    </div>
                </div>
                <p className="mb-4 text-xs text-faint">
                    Fiecare rând e un ciclu complet — cumpărare (mereu confirmată pe blockchain) și, alături, statusul vânzării ({pendingLots.length} în așteptare, {finalLots.length} finalizate).
                </p>
                {diagnosis && (
                    <pre className="mb-3 whitespace-pre-wrap rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-muted">{diagnosis.join("\n")}</pre>
                )}
                <CyclesTable lots={lots} currentPriceUsd={evaPriceUsd} />
            </Card>


            <Card className="overflow-x-auto">
                <h2 className="mb-1 text-sm font-medium text-foreground">Retrageri lunare — istoric ({sweeps.length})</h2>
                <p className="mb-4 text-xs text-faint">Fiecare încercare de retragere automată sau manuală, reușită sau nu.</p>
                <SweepsTable sweeps={sweeps} />
            </Card>
        </div>
    );
}

function Pager({
    page,
    setPage,
    totalItems,
    pageStart,
}: {
    page: number;
    setPage: React.Dispatch<React.SetStateAction<number>>;
    totalItems: number;
    pageStart: number;
}) {
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (totalItems <= PAGE_SIZE) return null;
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
            <p className="text-xs text-faint">
                Afișare {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, totalItems)} din {totalItems}
            </p>
            <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                    Anterior
                </Button>
                <span className="px-2 text-xs text-faint">
                    Pagina {page} din {totalPages}
                </span>
                <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                    Următor
                </Button>
            </div>
        </div>
    );
}

function SolscanLink({ signature, label }: { signature: string; label: string }) {
    return (
        <a
            href={`https://solscan.io/tx/${signature}`}
            target="_blank"
            rel="noreferrer"
            className="underline decoration-dotted hover:text-foreground"
        >
            {label}
        </a>
    );
}

function CyclesTable({ lots: tableLots, currentPriceUsd }: { lots: LotDTO[]; currentPriceUsd: number | null }) {
    const [page, setPage] = useState(1);
    const lotFilter = useLotStatusFilter(tableLots, PENDING_STATUSES);
    const lots = lotFilter.filtered;
    const pctOf = (l: LotDTO) =>
        PENDING_STATUSES.has(l.status) && currentPriceUsd ? ((currentPriceUsd - Number(l.buyPriceUsd)) / Number(l.buyPriceUsd)) * 100 : null;
    const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));
    const { sorted, sort, toggle } = useSort<LotDTO>(
        lots,
        {
            date: (l) => new Date(l.boughtAt).getTime(),
            status: (l) => l.status,
            placed: (l) => (l.sellOrderCreatedAt ? new Date(l.sellOrderCreatedAt).getTime() : null),
            executed: (l) => (l.status === "FILLED" && l.soldAt ? new Date(l.soldAt).getTime() : null),
            days: (l) => lotTiming(l.sellOrderCreatedAt, l.status === "FILLED" ? l.soldAt : null).days,
            amount: (l) => Number(l.buyAmountUsd),
            got: (l) => Number(l.evaAcquired),
            buy: (l) => Number(l.buyPriceUsd),
            fee: (l) => Number(l.buyFeeUsd),
            target: (l) => num(l.targetPriceUsd),
            current: (l) => (PENDING_STATUSES.has(l.status) ? currentPriceUsd : null),
            pct: pctOf,
            sold: (l) => num(l.sellProceedsUsd),
            pnl: (l) => num(l.realizedPnlUsd),
            remaining: (l) => Number(l.evaRemaining),
            checked: (l) => (l.lastCheckedAt ? new Date(l.lastCheckedAt).getTime() : null),
            quoted: (l) => num(l.quotedPriceUsd),
            slippage: (l) => (l.quotedPriceUsd ? ((Number(l.buyPriceUsd) - Number(l.quotedPriceUsd)) / Number(l.quotedPriceUsd)) * 100 : null),
        },
        { key: "date", dir: "desc" }
    );
    const onSort = (k: string) => {
        toggle(k);
        setPage(1);
    };
    const isAdmin = useIsAdmin();
    const [busyLotId, setBusyLotId] = useState<string | null>(null);
    const [rowMessage, setRowMessage] = useState<{ lotId: string; ok: boolean; text: string } | null>(null);

    async function handleSlippage(lot: LotDTO) {
        if (!window.confirm("Cresc toleranța de slippage a acestui ordin V2 la 6%? Ordinul rămâne pe loc; poate vinde până la 6% sub preț.")) return;
        setBusyLotId(lot.id);
        setRowMessage(null);
        try {
            const r = await setEvaV2SlippageAction(lot.id, 600);
            setRowMessage({ lotId: lot.id, ok: r.ok, text: r.message });
        } catch (err) {
            setRowMessage({ lotId: lot.id, ok: false, text: err instanceof Error ? err.message : "Modificarea a eșuat." });
        } finally {
            setBusyLotId(null);
        }
    }

    async function handleRecreate(lot: LotDTO) {
        const target = lot.targetPriceUsd ? formatPrice(Number(lot.targetPriceUsd)) : "—";
        if (!window.confirm(`Anulez ordinul V2 (EVA revine în wallet) și îl recreez la aceeași țintă (${target}) cu slippage 6%? Durează ~15-30 s.`)) return;
        setBusyLotId(lot.id);
        setRowMessage(null);
        try {
            const r = await recreateEvaV2OrderAction(lot.id);
            setRowMessage({ lotId: lot.id, ok: r.ok, text: r.message });
        } catch (err) {
            setRowMessage({ lotId: lot.id, ok: false, text: err instanceof Error ? err.message : "Recrearea a eșuat." });
        } finally {
            setBusyLotId(null);
        }
    }

    async function handleMigrate(lot: LotDTO) {
        const target = lot.targetPriceUsd ? formatPrice(Number(lot.targetPriceUsd)) : "—";
        if (!window.confirm(`Anulez ordinul V1 și îl recreez pe V2 la aceeași țintă (${target})?`)) return;
        setBusyLotId(lot.id);
        setRowMessage(null);
        try {
            const r = await migrateEvaLotToV2Action(lot.id);
            setRowMessage({ lotId: lot.id, ok: r.ok, text: r.message });
        } catch (err) {
            setRowMessage({ lotId: lot.id, ok: false, text: err instanceof Error ? err.message : "Migrarea a eșuat." });
        } finally {
            setBusyLotId(null);
        }
    }

    if (tableLots.length === 0) return <p className="text-sm text-muted">Niciun ciclu încă.</p>;
    const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
    const pageStart = (Math.min(page, totalPages) - 1) * PAGE_SIZE;
    const pageItems = sorted.slice(pageStart, pageStart + PAGE_SIZE);
    return (
        <>
            <div className="mb-4">
                <LotStatusFilter
                    labels={STATUS_LABEL_MAP}
                    counts={lotFilter.counts}
                    total={lotFilter.total}
                    selected={lotFilter.selected}
                    onChange={(next) => { lotFilter.setSelected(next); setPage(1); }}
                />
            </div>
            {lots.length === 0 && <p className="text-sm text-muted py-4">Niciun lot cu statusul selectat.</p>}
            <table className="w-full min-w-[2000px] text-left text-sm">
                <thead>
                    <tr className="text-xs uppercase tracking-wider text-faint">
                        <SortTh className="pb-2 pr-4" label="Data" k="date" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Status" k="status" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4 whitespace-nowrap" label="Ordin plasat" k="placed" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4 whitespace-nowrap" label="Executat" k="executed" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4 whitespace-nowrap" label="Zile" k="days" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Sumă" k="amount" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="EVA primit" k="got" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Preț cotat" k="quoted" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Preț cumpărare" k="buy" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Slippage" k="slippage" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Fee" k="fee" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Preț țintă" k="target" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Preț curent" k="current" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="%" k="pct" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Vândut" k="sold" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="P&L" k="pnl" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="EVA rămas" k="remaining" sort={sort} onSort={onSort} />
                        <SortTh className="pb-2 pr-4" label="Verificat" k="checked" sort={sort} onSort={onSort} />
                        <th className="pb-2 pr-4">Cumpărare</th>
                        <th className="pb-2 pr-4">Vânzare</th>
                        <th className="pb-2">Ordin</th>
                    </tr>
                </thead>
                <tbody>
                    {pageItems.map((lot) => {
                        const meta = statusMeta[lot.status] ?? statusMeta.PENDING_SELL_ORDER;
                        const Icon = meta.icon;
                        const isOpen = PENDING_STATUSES.has(lot.status);
                        const pctChange =
                            isOpen && currentPriceUsd ? ((currentPriceUsd - Number(lot.buyPriceUsd)) / Number(lot.buyPriceUsd)) * 100 : null;
                        // How much the actual fill price differed from the pre-trade quote
                        // (order fetched from Jupiter Ultra right before signing) — positive
                        // means the fill was worse (paid more per EVA) than quoted.
                        const buySlippagePct = lot.quotedPriceUsd
                            ? ((Number(lot.buyPriceUsd) - Number(lot.quotedPriceUsd)) / Number(lot.quotedPriceUsd)) * 100
                            : null;
                        return (
                            <tr key={lot.id} className="border-t border-white/[0.06]">
                                <td className="py-2 pr-4 text-muted">{format(new Date(lot.boughtAt), "d MMM, HH:mm")}</td>
                                <td className="py-2 pr-4">
                                    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs", meta.className)}>
                                        <Icon className="h-3 w-3" /> {meta.label}
                                    </span>
                                    {isOpen && lot.jupiterOrderKey && (
                                        <span className="ml-1 rounded border border-white/10 px-1 text-[10px] text-faint">V{lot.triggerVersion ?? 1}</span>
                                    )}
                                </td>
                                {(() => {
                                    const t = lotTiming(lot.sellOrderCreatedAt, lot.status === "FILLED" ? lot.soldAt : null);
                                    return (
                                        <>
                                            <td className="py-2 pr-4 whitespace-nowrap text-muted">{fmtLotDate(t.placed)}</td>
                                            <td className="py-2 pr-4 whitespace-nowrap text-muted">{fmtLotDate(t.executed)}</td>
                                            <td className="py-2 pr-4 whitespace-nowrap text-foreground">{fmtLotDays(t.days)}</td>
                                        </>
                                    );
                                })()}
                                <td className="py-2 pr-4 text-foreground">{formatUsd(Number(lot.buyAmountUsd))}</td>
                                <td className="py-2 pr-4 text-foreground">{Number(lot.evaAcquired).toFixed(3)}</td>
                                <td className="py-2 pr-4 text-faint">{lot.quotedPriceUsd ? formatPrice(Number(lot.quotedPriceUsd)) : "—"}</td>
                                <td className="py-2 pr-4 text-foreground">{formatPrice(Number(lot.buyPriceUsd))}</td>
                                <td className={cn("py-2 pr-4 font-medium", buySlippagePct === null ? "text-faint" : buySlippagePct > 0 ? "text-red-300" : "text-emerald-300")}>
                                    {buySlippagePct === null ? "—" : `${buySlippagePct >= 0 ? "+" : ""}${buySlippagePct.toFixed(2)}%`}
                                </td>
                                <td className="py-2 pr-4 text-faint">{formatUsdFee(Number(lot.buyFeeUsd))}</td>
                                <td className="py-2 pr-4 text-foreground">{lot.targetPriceUsd ? formatPrice(Number(lot.targetPriceUsd)) : "—"}</td>
                                <td className="py-2 pr-4 text-foreground">{isOpen && currentPriceUsd ? formatPrice(currentPriceUsd) : "—"}</td>
                                <td className={cn("py-2 pr-4 font-medium", pctChange === null ? "text-faint" : pctChange >= 0 ? "text-emerald-300" : "text-red-300")}>
                                    {pctChange === null ? "—" : `${pctChange >= 0 ? "+" : ""}${pctChange.toFixed(2)}%`}
                                </td>
                                <td className="py-2 pr-4 text-foreground">{lot.sellProceedsUsd ? formatUsd(Number(lot.sellProceedsUsd)) : "—"}</td>
                                <td className={cn("py-2 pr-4", lot.realizedPnlUsd && Number(lot.realizedPnlUsd) < 0 ? "text-red-300" : "text-emerald-300")}>
                                    {lot.realizedPnlUsd ? formatUsd(Number(lot.realizedPnlUsd)) : "—"}
                                </td>
                                <td className="py-2 pr-4 text-foreground">{Number(lot.evaRemaining).toFixed(3)}</td>
                                <td className="py-2 pr-4 text-faint" title={lot.lastCheckedAt ? new Date(lot.lastCheckedAt).toLocaleString("ro-RO") : undefined}>
                                    {lot.lastCheckedAt
                                        ? formatDistanceToNow(new Date(lot.lastCheckedAt), { addSuffix: true })
                                        : "încă neverificat"}
                                </td>
                                <td className="py-2 pr-4 text-faint">
                                    {lot.buyTxSignature ? <SolscanLink signature={lot.buyTxSignature} label="Vezi ↗" /> : "—"}
                                </td>
                                <td className="py-2 pr-4 text-faint">
                                    {lot.sellTxSignature ? (
                                        <SolscanLink signature={lot.sellTxSignature} label="Vânzare ↗" />
                                    ) : lot.sellOrderTxSignature ? (
                                        <SolscanLink signature={lot.sellOrderTxSignature} label="Creare ordin ↗" />
                                    ) : (
                                        "—"
                                    )}
                                </td>
                                <td className="py-2 text-faint">
                                    {isAdmin && lot.status === "OPEN" && (lot.triggerVersion ?? 1) === 1 ? (
                                        <Button variant="outline" size="sm" onClick={() => handleMigrate(lot)} disabled={busyLotId !== null}>
                                            {busyLotId === lot.id ? "Se mută…" : "Mută pe V2"}
                                        </Button>
                                    ) : isAdmin && lot.status === "OPEN" && lot.triggerVersion === 2 ? (
                                        <div className="flex flex-col items-start gap-1">
                                            {(lot.v2SlippageBps ?? 0) >= 600 ? (
                                                <span className="text-xs text-emerald-300">Slippage 6% ✓</span>
                                            ) : (
                                                <Button variant="outline" size="sm" onClick={() => handleSlippage(lot)} disabled={busyLotId !== null}>
                                                    {busyLotId === lot.id ? "Se aplică…" : "Slippage 6%"}
                                                </Button>
                                            )}
                                            {lot.sellOrderCreatedAt && Date.now() - new Date(lot.sellOrderCreatedAt).getTime() < 60 * 60 * 1000 ? (
                                                <span className="text-xs text-emerald-300">
                                                    Ordin recreat ✓ {new Date(lot.sellOrderCreatedAt).toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" })}
                                                </span>
                                            ) : (
                                                <Button variant="outline" size="sm" onClick={() => handleRecreate(lot)} disabled={busyLotId !== null}>
                                                    {busyLotId === lot.id ? "Se recreează…" : "Anulează și recreează V2"}
                                                </Button>
                                            )}
                                        </div>
                                    ) : (
                                        "—"
                                    )}
                                    {rowMessage?.lotId === lot.id && (
                                        <div className={cn("mt-1 max-w-[260px] whitespace-normal text-xs", rowMessage.ok ? "text-emerald-300" : "text-red-300")}>
                                            {rowMessage.text}
                                        </div>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            <Pager page={Math.min(page, totalPages)} setPage={setPage} totalItems={sorted.length} pageStart={pageStart} />
        </>
    );
}

function SweepsTable({ sweeps }: { sweeps: SweepDTO[] }) {
    const [page, setPage] = useState(1);
    if (sweeps.length === 0) return <p className="text-sm text-muted">Nicio retragere încă.</p>;
    const totalPages = Math.max(1, Math.ceil(sweeps.length / PAGE_SIZE));
    const pageStart = (Math.min(page, totalPages) - 1) * PAGE_SIZE;
    const pageItems = sweeps.slice(pageStart, pageStart + PAGE_SIZE);
    return (
        <>
            <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                    <tr className="text-xs uppercase tracking-wider text-faint">
                        <th className="pb-2 pr-4">Data</th>
                        <th className="pb-2 pr-4">Status</th>
                        <th className="pb-2 pr-4">Balanță înainte</th>
                        <th className="pb-2 pr-4">Sumă trimisă</th>
                        <th className="pb-2 pr-4">Sursă</th>
                        <th className="pb-2 pr-4">Eroare</th>
                        <th className="pb-2">Tranzacție</th>
                    </tr>
                </thead>
                <tbody>
                    {pageItems.map((sweep) => (
                        <tr key={sweep.id} className="border-t border-white/[0.06]">
                            <td className="py-2 pr-4 text-muted">{format(new Date(sweep.createdAt), "d MMM, HH:mm")}</td>
                            <td className="py-2 pr-4">
                                <span
                                    className={cn(
                                        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
                                        sweep.status === "SUCCESS"
                                            ? "text-emerald-300 bg-emerald-500/10 border-emerald-400/30"
                                            : "text-red-300 bg-red-500/10 border-red-400/30"
                                    )}
                                >
                                    {sweep.status === "SUCCESS" ? "Trimis" : "Eșuat"}
                                </span>
                            </td>
                            <td className="py-2 pr-4 text-foreground">{Number(sweep.balanceBeforeEva).toFixed(3)} EVA</td>
                            <td className="py-2 pr-4 text-foreground">{Number(sweep.amountEva).toFixed(3)} EVA</td>
                            <td className="py-2 pr-4 text-faint">{sweep.manual ? "manual" : "automat"}</td>
                            <td className="py-2 pr-4 text-red-300">{sweep.errorMessage ?? "—"}</td>
                            <td className="py-2 text-faint">
                                {sweep.txSignature ? <SolscanLink signature={sweep.txSignature} label="Vezi ↗" /> : "—"}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <Pager page={Math.min(page, totalPages)} setPage={setPage} totalItems={sweeps.length} pageStart={pageStart} />
        </>
    );
}

function StatCard({ label, value, positive }: { label: string; value: string; positive?: boolean }) {
    return (
        <Card className="p-4">
            <p className="text-xs text-faint">{label}</p>
            <p className={cn("mt-1 font-display text-lg font-medium", positive === undefined ? "text-foreground" : positive ? "text-emerald-300" : "text-red-300")}>
                {value}
            </p>
        </Card>
    );
}
