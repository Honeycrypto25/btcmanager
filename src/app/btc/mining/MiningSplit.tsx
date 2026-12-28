"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Card, Button } from "@/components/ui/core";
import { EvolutionCard, FlowCard, WeeklyCard, type AddrHist } from "./MiningCharts";
import LastBlocks from "./LastBlocks";
import type { FoundBlock } from "@/lib/mining/split";

interface Owner {
    person: string;
    percent: number;
}
interface Worker {
    key: string;
    pool: string;
    name: string;
    work: number;
    ths: number;
    owners: Owner[];
    /** Highest share difficulty ever, on any pool (0 when not known). */
    best?: number;
}
interface AddressView {
    /** One id for the whole group: all the miners share one pot. */
    address: string;
    /** The reward addresses the miners use or have used. */
    addresses: string[];
    workers: Worker[];
    rows: { person: string; work: number; sharePct: number; ths: number }[];
    total: number;
    ths: number;
    /** When the current period began (ISO), or null when it began with the first sample. */
    periodStart: string | null;
}
type PersonRow = AddressView["rows"][number];
/** A closed period: what each person had when it ended (the server saves it when a new person joins or the button is pressed). */
interface PeriodRow {
    id: string;
    address: string;
    startedAt: string;
    endedAt: string;
    reason: string;
    rows: { person: string; work: number; sharePct: number }[];
    total: number;
}
interface Payload {
    canEdit: boolean;
    live: boolean;
    asOf: string;
    addresses: AddressView[];
    found?: FoundBlock[];
}

const POOL_LABEL: Record<string, string> = { ck: "solo.ckpool", de: "desolo", fr: "frsolo", eu: "eusolo", st: "stratum.ckpool", pp: "public-pool", at: "AtlasPool", ms: "Mineshop", md: "Mineshop DE" };
const short = (a: string) => (a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);
const fmtWork = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
const fmtTh = (v: number) => (v > 0 ? v.toFixed(2) : "–");
const fmtStamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

type Draft = { key: string; rows: { person: string; percent: string }[] };

const PALETTE = ["#d6a24c", "#52c98a", "#6aa9ff", "#b58cff", "#ff7a9c", "#4fd1c5", "#f0a35e", "#c8d65a", "#e2735c", "#9aa6ff"];
const GREY = "#7d7b72";
const REDUCED = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

const CSS = `
@keyframes ms-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes ms-ping{0%{transform:scale(.6);opacity:.9}80%,100%{transform:scale(1.9);opacity:0}}
@keyframes ms-pop{0%{transform:scale(.6);opacity:0}100%{transform:none;opacity:1}}
@keyframes ms-pulse{0%{box-shadow:0 0 0 0 rgba(82,201,138,.55)}70%{box-shadow:0 0 0 7px rgba(82,201,138,0)}100%{box-shadow:0 0 0 0 rgba(82,201,138,0)}}
.ms-rise{animation:ms-rise .6s cubic-bezier(.2,.8,.2,1) both;animation-delay:var(--d,0s)}
.ms-pop{animation:ms-pop .5s cubic-bezier(.2,.9,.3,1.4) both}
.ms-ping::after{content:"";position:absolute;inset:-4px;border-radius:9999px;border:1.5px solid #52c98a;animation:ms-ping 1.8s cubic-bezier(0,0,.2,1) infinite}
.ms-dot-on{animation:ms-pulse 2s infinite}
.ms-glow::after{content:"";position:absolute;right:-40px;top:-40px;width:120px;height:120px;border-radius:9999px;background:radial-gradient(circle,var(--c),transparent 70%);opacity:.1;transition:opacity .3s;pointer-events:none}
.ms-glow:hover::after{opacity:.22}
.ms-rib{fill:none;transition:opacity .25s}
.ms-flowp{fill:none;stroke-linecap:round;stroke-dasharray:1 17;animation:ms-flow var(--dur,3s) linear infinite;transition:opacity .25s}
@keyframes ms-flow{to{stroke-dashoffset:-36}}
.ms-bar rect{transform-box:fill-box;transform-origin:50% 100%;animation:ms-grow .8s cubic-bezier(.2,.8,.2,1) both;animation-delay:var(--bd,0s)}
@keyframes ms-grow{from{transform:scaleY(0)}}
@media (prefers-reduced-motion:reduce){.ms-rise,.ms-pop,.ms-ping::after,.ms-dot-on,.ms-flowp,.ms-bar rect{animation:none!important}}
`;

/** A number that glides to its new value instead of jumping. */
const vars = (o: Record<string, string>) => o as CSSProperties;

function useAnimated(target: number, ms = 800): number {
    const reduce = REDUCED();
    const [v, setV] = useState(0);
    const cur = useRef(0);
    useEffect(() => {
        if (reduce) return;
        const start = cur.current;
        const delta = target - start;
        const t0 = performance.now();
        let raf = 0;
        const step = (t: number) => {
            const p = Math.min(1, (t - t0) / ms);
            cur.current = start + delta * (1 - Math.pow(1 - p, 3));
            setV(cur.current);
            if (p < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [target, ms, reduce]);
    return reduce ? target : v;
}
function Num({ value, fmt }: { value: number; fmt: (v: number) => string }) {
    return <>{fmt(useAnimated(value))}</>;
}

function Spark({ vals, color }: { vals: number[]; color: string }) {
    if (vals.length < 2) return <span className="ml-auto h-[26px] w-[70px] shrink-0" />;
    const mn = Math.min(...vals);
    const mx = Math.max(...vals);
    const range = mx - mn || 1;
    const d = vals.map((v, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * 70).toFixed(1)} ${(24 - ((v - mn) / range) * 20 - 2).toFixed(1)}`).join(" ");
    return (
        <svg className="ml-auto h-[26px] w-[70px] shrink-0" viewBox="0 0 70 26" preserveAspectRatio="none" aria-hidden>
            <path d={`${d} L70 26 L0 26Z`} fill={color} opacity=".12" />
            <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
    );
}

/** The ring: each person's share of the reward, drawn in their colour. */
function Donut({ rows, color, ths, ready }: { rows: { person: string; sharePct: number }[]; color: (p: string) => string; ths: number; ready: boolean }) {
    const R = 74;
    const C = 2 * Math.PI * R;
    const gap = rows.length > 1 ? 2.5 : 0;
    const motion = "stroke-dasharray .9s cubic-bezier(.2,.8,.2,1), stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)";
    return (
        <div className="relative mx-auto h-52 w-52">
            <svg viewBox="0 0 180 180" className="block h-full w-full" style={{ filter: "drop-shadow(0 0 22px rgba(214,162,76,.10))" }} role="img" aria-label="Share of the reward by person">
                <circle cx="90" cy="90" r={R} fill="none" stroke="rgba(255,255,255,.05)" strokeWidth="20" />
                {rows.map((r, i) => {
                    const len = Math.max(0, (r.sharePct / 100) * C - gap);
                    const off = -(rows.slice(0, i).reduce((x, y) => x + y.sharePct, 0) / 100) * C;
                    return <circle key={r.person} cx="90" cy="90" r={R} fill="none" strokeWidth="20" stroke={color(r.person)} transform="rotate(-90 90 90)" style={{ strokeDasharray: ready ? `${len} ${C - len}` : `0 ${C}`, strokeDashoffset: off, transition: motion }} />;
                })}
            </svg>
            <div className="absolute inset-0 grid place-content-center text-center">
                <b className="font-display text-4xl font-semibold leading-none tracking-tight tabular-nums">
                    <Num value={ths} fmt={(v) => v.toFixed(2)} />
                </b>
                <small className="mt-1.5 text-[11px] uppercase tracking-widest text-muted">TH/s now</small>
                <span className="mt-2.5 text-[11px] text-muted">
                    {rows.length} {rows.length === 1 ? "person" : "people"}
                </span>
            </div>
        </div>
    );
}

const MINER_PALETTE = ["#7fd1e8", "#ff9f80", "#b4e05a", "#a99cff", "#f2d48b", "#ff8fc0", "#5fd3a5", "#e08fff", "#ffc857", "#8fb8ff"];

/** The second ring: how much each miner produces right now, whoever owns it (no ownership percentages). */
function MinerDonut({ miners, ready }: { miners: { key: string; name: string; ths: number }[]; ready: boolean }) {
    const R = 74;
    const C = 2 * Math.PI * R;
    const total = miners.reduce((sum, m) => sum + m.ths, 0);
    // miners that are off are left out; the colour is picked before that, so it does not change when another miner goes off
    const rows = miners.map((m, i) => ({ ...m, pct: total > 0 ? (m.ths / total) * 100 : 0, color: MINER_PALETTE[i % MINER_PALETTE.length] })).filter((m) => m.ths >= 0.005);
    const drawn = rows.filter((r) => r.pct > 0);
    const gap = drawn.length > 1 ? 2.5 : 0;
    const top = rows.reduce<(typeof rows)[number] | null>((b, r) => (!b || r.pct > b.pct ? r : b), null);
    const motion = "stroke-dasharray .9s cubic-bezier(.2,.8,.2,1), stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)";
    return (
        <div data-testid="miner-donut">
            <div className="relative mx-auto h-52 w-52">
                <svg viewBox="0 0 180 180" className="block h-full w-full" style={{ filter: "drop-shadow(0 0 22px rgba(127,209,232,.10))" }} role="img" aria-label="Hashrate by miner">
                    <circle cx="90" cy="90" r={R} fill="none" stroke="rgba(255,255,255,.05)" strokeWidth="14" />
                    {drawn.map((r) => {
                        const len = Math.max(0, (r.pct / 100) * C - gap);
                        const off = -(rows.slice(0, rows.indexOf(r)).reduce((x, y) => x + y.pct, 0) / 100) * C;
                        return <circle key={r.key} data-testid="miner-seg" cx="90" cy="90" r={R} fill="none" strokeWidth="14" stroke={r.color} transform="rotate(-90 90 90)" style={{ strokeDasharray: ready ? `${len} ${C - len}` : `0 ${C}`, strokeDashoffset: off, transition: motion }} />;
                    })}
                </svg>
                <div className="absolute inset-0 grid place-content-center px-9 text-center">
                    {top && top.pct > 0 ? (
                        <>
                            <b className="font-display text-3xl font-semibold leading-none tracking-tight tabular-nums">
                                <Num value={top.pct} fmt={(v) => `${Math.round(v)}%`} />
                            </b>
                            <small className="mt-1.5 truncate text-[11px] uppercase tracking-widest text-muted">{top.name}</small>
                            <span className="mt-2 text-[11px] text-muted">
                                {rows.length} {rows.length === 1 ? "miner" : "miners"}
                            </span>
                        </>
                    ) : (
                        <span className="text-xs text-muted">No miner online</span>
                    )}
                </div>
            </div>
            <ul className="mx-auto mt-2 grid max-w-[208px] gap-1.5">
                {rows.map((r) => (
                    <li key={r.key} className="flex items-center gap-2 text-xs" data-testid="miner-legend">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: r.color, opacity: r.pct > 0 ? 1 : 0.3 }} />
                        <span className="min-w-0 flex-1 truncate text-left text-foreground">{r.name}</span>
                        <span className="tabular-nums text-muted">{r.ths > 0 ? `${r.ths.toFixed(2)} TH/s` : "off"}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function Kpi({ label, unit, children }: { label: string; unit: string; children: React.ReactNode }) {
    return (
        <div>
            <small className="block text-[11px] uppercase tracking-widest text-muted">{label}</small>
            <b className="font-display text-lg font-semibold tabular-nums text-foreground">
                {children}
                <em className="ml-1 text-xs font-normal not-italic text-muted">{unit}</em>
            </b>
        </div>
    );
}

/** The overall split as a plain table: one row per person, with a total row. */
function OverallTable({ rows, total, ths, color, minersOf }: { rows: PersonRow[]; total: number; ths: number; color: (p: string) => string; minersOf: (p: string) => number }) {
    return (
        <div className="overflow-x-auto rounded-[14px] border border-border bg-surface-strong" data-testid="overall-table">
            <table className="w-full min-w-[420px] border-collapse text-xs">
                <caption className="px-3.5 pb-1 pt-3 text-left text-[13px] font-semibold text-foreground">Overall split</caption>
                <thead>
                    <tr className="text-left text-[11px] uppercase tracking-widest text-muted">
                        <th className="px-3.5 py-2 font-medium">Person</th>
                        <th className="px-2 py-2 text-right font-medium">Miners</th>
                        <th className="px-2 py-2 text-right font-medium">TH/s now</th>
                        <th className="px-2 py-2 text-right font-medium">Work (TH/s·h)</th>
                        <th className="px-3.5 py-2 text-right font-medium">Share</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r) => (
                        <tr key={r.person} className="border-t border-border" data-testid="overall-row">
                            <td className="px-3.5 py-2">
                                <span className="inline-flex items-center gap-2 text-foreground">
                                    <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: color(r.person) }} />
                                    {r.person}
                                </span>
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums text-muted">{minersOf(r.person)}</td>
                            <td className="px-2 py-2 text-right tabular-nums text-foreground">{fmtTh(r.ths)}</td>
                            <td className="px-2 py-2 text-right tabular-nums text-foreground">{fmtWork(r.work)}</td>
                            <td className="px-3.5 py-2 text-right">
                                <div className="ml-auto flex items-center justify-end gap-2">
                                    <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-white/5 sm:block">
                                        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, r.sharePct))}%`, background: color(r.person) }} />
                                    </span>
                                    <b className="w-14 text-right font-semibold tabular-nums text-foreground">{r.sharePct.toFixed(2)}%</b>
                                </div>
                            </td>
                        </tr>
                    ))}
                </tbody>
                <tfoot>
                    <tr className="border-t border-border-strong text-muted" data-testid="overall-total">
                        <td className="px-3.5 py-2 font-medium">Total</td>
                        <td className="px-2 py-2" />
                        <td className="px-2 py-2 text-right tabular-nums">{fmtTh(ths)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{fmtWork(total)}</td>
                        <td className="px-3.5 py-2 text-right font-semibold tabular-nums">100%</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
}

function PersonCard({ r, color, moved, moveKey, miners, vals, ready, delay }: { r: PersonRow; color: string; moved: number; moveKey: string; miners: number; vals: number[]; ready: boolean; delay: number }) {
    const un = r.person === "Unassigned";
    return (
        <div
            className={`ms-rise ms-glow relative overflow-hidden rounded-[14px] border bg-surface-strong p-3.5 transition duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-[0_10px_30px_rgba(0,0,0,.35)] ${un ? "border-dashed" : ""} border-border`}
            style={vars({ "--c": color, "--d": `${delay}s` })}
        >
            <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: color }} />
            <div className="flex items-center gap-2.5">
                <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-sm font-semibold" style={{ background: `color-mix(in srgb, ${color} 18%, transparent)`, color }}>
                    {r.person.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                    <b className="block truncate text-sm font-semibold text-foreground">{r.person}</b>
                    <small className="text-[11.5px] text-muted">
                        <Num value={r.ths} fmt={fmtTh} /> TH/s now
                    </small>
                </div>
                <Spark vals={vals} color={color} />
            </div>
            <div className="mb-2 mt-3 flex items-baseline gap-1.5">
                <b className="font-display text-[34px] font-semibold leading-none tracking-tight tabular-nums text-foreground">
                    <Num value={r.sharePct} fmt={(v) => v.toFixed(2)} />
                </b>
                <span className="text-lg text-muted">%</span>
                {Math.abs(moved) >= 0.005 && (
                    <span key={moveKey} className={`ms-pop ml-1 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${moved > 0 ? "bg-emerald-400/15 text-emerald-400" : "bg-rose-400/15 text-rose-400"}`}>
                        {moved > 0 ? "▲" : "▼"} {Math.abs(moved).toFixed(2)}
                    </span>
                )}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full transition-[width] duration-[900ms] ease-out" style={{ width: ready ? `${r.sharePct}%` : "0%", background: `linear-gradient(90deg, color-mix(in srgb, ${color} 70%, #000), ${color})`, boxShadow: `0 0 12px ${color}` }} />
            </div>
            <div className="mt-2.5 flex justify-between text-xs text-muted">
                <span>
                    work{" "}
                    <b className="font-mono font-medium text-foreground">
                        <Num value={r.work} fmt={fmtWork} />
                    </b>
                </span>
                <span className="font-mono">
                    {miners} {miners === 1 ? "miner" : "miners"} online
                </span>
            </div>
            {un && <p className="mt-2 text-[11.5px] text-primary-strong">Set the owners of these miners below</p>}
        </div>
    );
}

/** Who owns which miner, and how a block reward would be split between the owners. */
type Pts = [number, number][];
const HOUR = 3600000;
/* ------------------------------------------------------------------ averages with a trend arrow */

const DAY_MS = 86400000;
interface TrendStat {
    cur: number | null;
    /** Change against the period before, in percent; null when there is no comparable earlier period yet. */
    pct: number | null;
}
interface AvgStats {
    d7: TrendStat;
    d30: TrendStat;
    all: TrendStat;
}

/** Mean of the samples with from <= time < to; null when fewer than `min` samples fall in that span. */
function meanIn(pts: Pts, from: number, to: number, min: number): number | null {
    let sum = 0;
    let n = 0;
    for (const [t, v] of pts) {
        if (t >= from && t < to) {
            sum += v;
            n++;
        }
    }
    return n >= min ? sum / n : null;
}
const changePct = (cur: number | null, prev: number | null): number | null => (cur === null || prev === null || !(prev > 0) ? null : ((cur - prev) / prev) * 100);

/**
 * Average hashrate over the last 7 days, the last 30 days and the whole history, each with its change against the period before.
 * An earlier period is only compared when at least half of its hourly samples exist, so a young miner shows no arrow instead of a wrong one.
 * The overall average is compared with the last 7 days, once there are two weeks of history.
 */
function avgStats(pts: Pts, now: number): AvgStats | null {
    if (!pts.length) return null;
    const first = pts[0][0];
    const cur7 = meanIn(pts, now - 7 * DAY_MS, now + 1, 1);
    const cur30 = meanIn(pts, now - 30 * DAY_MS, now + 1, 1);
    const all = meanIn(pts, 0, now + 1, 1);
    return {
        d7: { cur: cur7, pct: changePct(cur7, meanIn(pts, now - 14 * DAY_MS, now - 7 * DAY_MS, 84)) },
        d30: { cur: cur30, pct: changePct(cur30, meanIn(pts, now - 60 * DAY_MS, now - 30 * DAY_MS, 360)) },
        all: { cur: all, pct: first <= now - 14 * DAY_MS ? changePct(cur7, all) : null },
    };
}

function Delta({ pct }: { pct: number }) {
    const flat = Math.abs(pct) < 0.5;
    const up = pct > 0;
    const text = Math.abs(pct) >= 10 ? Math.abs(pct).toFixed(0) : Math.abs(pct).toFixed(1);
    return (
        <span
            data-testid="avg-delta"
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${flat ? "bg-white/5 text-muted" : up ? "bg-emerald-500/10 text-emerald-400" : "bg-rose-500/10 text-rose-400"}`}
        >
            {flat ? "≈" : up ? "▲" : "▼"} {flat ? "0" : text}%
        </span>
    );
}

/** The three average tiles: last 7 days, last 30 days and overall, each with an arrow against the period before. */
function AvgTiles({ s }: { s: AvgStats | null }) {
    const tile = (label: string, st: TrendStat, withArrow: string, without: string) => (
        <div className="rounded-[11px] border border-border bg-background/40 px-3 py-2" data-testid="avg-tile">
            <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-[15px] font-medium text-foreground">
                    {st.cur === null || !(st.cur > 0) ? "–" : st.cur.toFixed(2)}
                    <span className="ml-1 text-xs font-normal text-muted">TH/s</span>
                </span>
                {st.pct !== null && <Delta pct={st.pct} />}
            </div>
            <div className="mt-0.5 text-[11px] text-muted">{st.pct !== null ? withArrow : without}</div>
        </div>
    );
    return (
        <div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {tile("Average 7 d", s?.d7 ?? { cur: null, pct: null }, "vs the 7 days before", "no earlier week to compare yet")}
                {tile("Average 30 d", s?.d30 ?? { cur: null, pct: null }, "vs the 30 days before", "no earlier month to compare yet")}
                {tile("Average overall", s?.all ?? { cur: null, pct: null }, "last 7 d vs overall", "since the first sample")}
            </div>
            <p className="mt-1.5 text-[11px] text-muted">Every hourly sample counts, including the hours the miner was off.</p>
        </div>
    );
}

/** The same averages for all the miners of an address together, from the hour by hour history of the address. */
function AllMinersStats({ hist }: { hist: AddrHist }) {
    const [now] = useState(() => Date.now());
    const n = hist.persons.length ? (hist.ths[hist.persons[0]]?.length ?? 0) : 0;
    const pts: Pts = Array.from({ length: n }, (_, i) => [hist.t0 + i * HOUR, hist.persons.reduce((a, p) => a + (hist.ths[p]?.[i] ?? 0), 0)]);
    return (
        <div className="mb-5" data-testid="all-miners-stats">
            <h3 className="mb-2.5 text-[15px] font-semibold text-foreground">All miners together</h3>
            <AvgTiles s={avgStats(pts, now)} />
        </div>
    );
}


const RANGES = [
    { label: "24 h", hours: 24 },
    { label: "7 d", hours: 168 },
    { label: "30 d", hours: 720 },
];
const fmtWhen = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

/** The history of one miner, read from the hourly samples only when the miner is opened. */
function MinerPanel({ w, color, historyUrl, pts, onLoaded, onLocked }: { w: Worker; color: (p: string) => string; historyUrl: string; pts: Pts | undefined; onLoaded: (key: string, pts: Pts) => void; onLocked?: () => void }) {
    const [err, setErr] = useState<string | null>(null);
    const [range, setRange] = useState(168);
    const [hover, setHover] = useState<number | null>(null);
    const [now] = useState(() => Date.now());

    useEffect(() => {
        if (pts) return; // opened before: the figures are already here
        let cancelled = false;
        (async () => {
            try {
                const r = await fetch(`${historyUrl}?key=${encodeURIComponent(w.key)}&days=120`, { cache: "no-store" });
                if (r.status === 401 && onLocked) {
                    if (!cancelled) onLocked();
                    return;
                }
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = (await r.json()) as { points: Pts };
                if (cancelled) return;
                onLoaded(w.key, j.points);
            } catch (e) {
                if (!cancelled) setErr((e as Error).message);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [w.key, historyUrl, pts, onLoaded, onLocked]);

    const c0 = w.owners.length ? color(w.owners[0].person) : GREY;
    const sumPct = w.owners.reduce((a, o) => a + o.percent, 0) || 100;
    const owners = w.owners.length ? w.owners : [{ person: "Unassigned", percent: 100 }];

    let body: React.ReactNode;
    if (err) body = <p className="text-sm text-rose-400">Could not load the history ({err}).</p>;
    else if (!pts) body = <p className="text-sm text-muted">Loading the history…</p>;
    else if (pts.length === 0) body = <p className="text-sm text-muted">No hourly samples yet for this miner. They are saved every hour, so the history appears after the next one.</p>;
    else {
        const t1 = now;
        const t0 = t1 - range * HOUR;
        const inRange = pts.filter(([t]) => t >= t0);
        const vals = inRange.map(([, v]) => v);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
        const peak = vals.length ? Math.max(...vals) : 0;
        // the current hour is left out: its sample may simply not have been taken yet
        const lastFull = Math.floor(now / HOUR) * HOUR - HOUR;
        const done = pts.filter(([t]) => t <= lastFull && t >= lastFull - 719 * HOUR);
        const span = Math.max(1, Math.floor((lastFull - (done.length ? done[0][0] : lastFull)) / HOUR) + 1);
        const uptime = done.length ? Math.min(100, (done.filter(([, v]) => v > 0).length / span) * 100) : 100;
        const d = new Date(now);
        const weekStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * 86400000;
        const sum = (a: number, b: number) => pts.filter(([t]) => t >= a && t < b).reduce((x, [, v]) => x + v, 0);
        const thisWeek = sum(weekStart, Infinity);
        const lastWeek = sum(weekStart - 7 * 86400000, weekStart);

        const W = 640, TOP = 10, BOT = 128;
        const max = Math.max(peak, 0.1) * 1.12;
        const X = (t: number) => ((t - t0) / (t1 - t0)) * W;
        const Y = (v: number) => BOT - (v / max) * (BOT - TOP);
        const runs: Pts[] = [];
        for (const p of inRange) {
            const last = runs[runs.length - 1];
            if (last && p[0] - last[last.length - 1][0] <= 3 * HOUR) last.push(p);
            else runs.push([p]);
        }
        const line = (r: Pts) => r.map(([t, v], i) => `${i ? "L" : "M"}${X(t).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
        const hp = hover != null ? inRange[hover] : null;
        const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
            if (!inRange.length) return;
            const box = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - box.left) / (box.width || W)) * W;
            let best = 0;
            for (let i = 1; i < inRange.length; i++) if (Math.abs(X(inRange[i][0]) - x) < Math.abs(X(inRange[best][0]) - x)) best = i;
            setHover(best);
        };
        const stat = (label: string, value: string, unit?: string) => (
            <div className="rounded-[11px] border border-border bg-background/40 px-3 py-2">
                <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
                <div className="mt-0.5 font-mono text-[15px] font-medium text-foreground">
                    {value}
                    {unit && <span className="ml-1 text-xs font-normal text-muted">{unit}</span>}
                </div>
            </div>
        );
        body = (
            <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    {stat("Average", vals.length ? fmtTh(avg) : "–", "TH/s")}
                    {stat("Peak", vals.length ? fmtTh(peak) : "–", "TH/s")}
                    {stat("Uptime 30 d", `${uptime.toFixed(1)}%`)}
                    {stat("This week", fmtWork(thisWeek), "TH/s·h")}
                    {stat("Last week", fmtWork(lastWeek), "TH/s·h")}
                    {stat("Total work", fmtWork(w.work), "TH/s·h")}
                </div>
                <div className="mt-2" data-testid="miner-averages">
                    <AvgTiles s={avgStats(pts, now)} />
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted">Hashrate, hourly samples</span>
                    <div className="flex gap-1">
                        {RANGES.map((r) => (
                            <button
                                key={r.hours}
                                className={`rounded-full border px-2.5 py-0.5 text-xs transition ${range === r.hours ? "border-primary bg-primary/15 text-primary-strong" : "border-border text-muted hover:text-foreground"}`}
                                onClick={() => {
                                    setRange(r.hours);
                                    setHover(null);
                                }}
                            >
                                {r.label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="relative mt-1.5">
                    {hp && (
                        <div
                            className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-border-strong bg-surface px-2 py-1 text-xs text-foreground shadow-lg"
                            style={{ left: `${Math.min(88, Math.max(12, (X(hp[0]) / W) * 100))}%`, top: 0 }}
                            data-testid="miner-tip"
                        >
                            {fmtWhen(hp[0])} · <b className="font-mono">{fmtTh(hp[1])}</b> TH/s
                        </div>
                    )}
                    <svg viewBox={`0 0 ${W} ${BOT + 4}`} preserveAspectRatio="none" className="block h-[132px] w-full" role="img" aria-label={`Hashrate of ${w.name}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
                        <line x1="0" x2={W} y1={BOT} y2={BOT} stroke="currentColor" strokeOpacity=".12" vectorEffect="non-scaling-stroke" />
                        <line x1="0" x2={W} y1={Y(max / 1.12 / 2)} y2={Y(max / 1.12 / 2)} stroke="currentColor" strokeOpacity=".06" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />
                        {runs.map((r, i) =>
                            r.length === 1 ? (
                                <line key={i} x1={X(r[0][0])} x2={X(r[0][0])} y1={Y(r[0][1])} y2={Y(r[0][1])} stroke={c0} strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                            ) : (
                                <g key={i}>
                                    <path d={`${line(r)} L${X(r[r.length - 1][0]).toFixed(1)},${BOT} L${X(r[0][0]).toFixed(1)},${BOT} Z`} fill={c0} fillOpacity=".16" />
                                    <path d={line(r)} fill="none" stroke={c0} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                                </g>
                            ),
                        )}
                        {hp && <line x1={X(hp[0])} x2={X(hp[0])} y1={TOP} y2={BOT} stroke="currentColor" strokeOpacity=".25" vectorEffect="non-scaling-stroke" />}
                    </svg>
                    {hp && (
                        <span
                            data-testid="miner-dot"
                            className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-[#0b0b0a]"
                            style={{ left: `${(X(hp[0]) / W) * 100}%`, top: `${(Y(hp[1]) / (BOT + 4)) * 132}px`, background: c0 }}
                        />
                    )}
                    <div className="mt-1 flex justify-between text-[11px] text-muted">
                        <span>{fmtWhen(t0)}</span>
                        <span>now</span>
                    </div>
                    {inRange.length === 0 && <p className="mt-1 text-xs text-muted">No samples in this period.</p>}
                </div>
            </>
        );
    }

    return (
        <div className="ms-rise mt-3 border-t border-border pt-3" data-testid="miner-panel">
            {body}
            <div className="mt-4">
                <div className="mb-1.5 text-xs text-muted">Who gets this miner&apos;s work</div>
                <div className="space-y-1.5">
                    {owners.map((o) => {
                        const pct = (o.percent / sumPct) * 100;
                        const c = color(o.person);
                        return (
                            <div key={o.person} className="flex items-center gap-2.5 text-xs">
                                <span className="w-24 shrink-0 truncate font-medium" style={{ color: c }}>{o.person}</span>
                                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: c }} />
                                </div>
                                <span className="w-32 shrink-0 text-right font-mono text-muted">
                                    {fmtWork((w.work * pct) / 100)} TH/s·h · {pct.toFixed(0)}%
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

/** 2495774302 -> "2.50G". */
function fmtDiff(d: number): string {
    const u = ["", "K", "M", "G", "T", "P"];
    let i = 0;
    while (d >= 1000 && i < u.length - 1) {
        d /= 1000;
        i++;
    }
    return `${d >= 100 ? d.toFixed(0) : d.toFixed(2)}${u[i]}`;
}

export default function MiningSplit({
    refreshMs = 30000,
    dataUrl = "/api/mining/split?live=1",
    historyUrl = "/api/mining/split/history",
    periodsUrl = "/api/mining/periods",
    readOnly = false,
    onLocked,
    actions,
}: {
    refreshMs?: number;
    /** Where the figures come from. A share link reads its own, read-only route. */
    dataUrl?: string;
    /** Where the hourly history of one miner comes from (opened with a click on the miner). */
    historyUrl?: string;
    /** Where the closed periods come from. */
    periodsUrl?: string;
    /** No editing of owners, whatever the server says. */
    readOnly?: boolean;
    /** Called when the server says the access ended (share link: the cookie expired or the link was changed). */
    onLocked?: () => void;
    /** Extra buttons next to the Live pill. */
    actions?: React.ReactNode;
}) {
    const [data, setData] = useState<Payload | null>(null);
    const [prev, setPrev] = useState<Payload | null>(null); // the figures before the latest refresh, to show which way each share moved
    const dataRef = useRef<Payload | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [openKeys, setOpenKeys] = useState<Set<string>>(new Set()); // miners whose statistics are open
    const [histCache, setHistCache] = useState<Record<string, Pts>>({}); // a miner opened again does not read the database again
    const [addrHist, setAddrHist] = useState<Record<string, AddrHist>>({}); // hour by hour history of the group, for the evolution and weekly charts
    const [histTick, setHistTick] = useState(0);
    const [showOffline, setShowOffline] = useState(false); // the miners list starts with the online ones only
    const [periods, setPeriods] = useState<PeriodRow[]>([]); // closed periods: read when the page opens and after one is closed, not on every refresh
    const [periodsTick, setPeriodsTick] = useState(0);
    const [confirmNew, setConfirmNew] = useState<string[] | null>(null); // new names waiting for the user to decide about closing the period
    const [closing, setClosing] = useState(false); // "start a new period" waits for a second click
    const onLoaded = useCallback((k: string, p: Pts) => setHistCache((c) => ({ ...c, [k]: p })), []);
    const toggleOpen = (k: string) =>
        setOpenKeys((o) => {
            const n = new Set(o);
            if (n.has(k)) n.delete(k);
            else n.add(k);
            return n;
        });
    const [msg, setMsg] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [hist, setHist] = useState<Record<string, number[]>>({}); // hashrate of each person over the refreshes, for the small trend lines
    const [ready, setReady] = useState(false); // false for the first frame, so the ring and the bars grow in

    useEffect(() => {
        const id = requestAnimationFrame(() => setReady(true));
        return () => cancelAnimationFrame(id);
    }, []);

    const [tick, setTick] = useState(0);
    const reload = () => setTick((t) => t + 1);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const r = await fetch(dataUrl, { cache: "no-store" });
                if (r.status === 401 && onLocked) {
                    if (!cancelled) onLocked();
                    return;
                }
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = (await r.json()) as Payload;
                if (cancelled) return;
                setPrev(dataRef.current);
                dataRef.current = j;
                setData(j);
                setHist((h) => {
                    const n = { ...h };
                    for (const a of j.addresses) for (const r of a.rows) n[`${a.address}|${r.person}`] = [...(n[`${a.address}|${r.person}`] ?? []), r.ths].slice(-40);
                    return n;
                });
                setError(null);
            } catch (e) {
                if (!cancelled) setError((e as Error).message);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [tick, dataUrl, onLocked]);

    // the hourly history behind the evolution and weekly charts: read when the page opens, again after the owners change and every 10 minutes
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const r = await fetch(`${historyUrl}?all=1`, { cache: "no-store" });
                if (r.status === 401 && onLocked) {
                    if (!cancelled) onLocked();
                    return;
                }
                if (!r.ok) return;
                const j = (await r.json()) as { addresses: AddrHist[] };
                if (!cancelled) setAddrHist(Object.fromEntries((j.addresses ?? []).filter((h) => h && Array.isArray(h.persons) && h.persons.length > 0).map((h) => [h.address, h])));
            } catch {
                // the charts simply stay as they were
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [historyUrl, histTick, onLocked]);
    useEffect(() => {
        const id = setInterval(() => {
            if (document.visibilityState === "visible") setHistTick((t) => t + 1);
        }, 600000);
        return () => clearInterval(id);
    }, []);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const r = await fetch(periodsUrl, { cache: "no-store" });
                if (r.status === 401 && onLocked) {
                    if (!cancelled) onLocked();
                    return;
                }
                if (!r.ok) return;
                const j = (await r.json()) as { periods?: PeriodRow[] };
                if (!cancelled) setPeriods(Array.isArray(j.periods) ? j.periods : []);
            } catch {
                // the table simply stays as it was
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [periodsUrl, periodsTick, onLocked]);

    // refresh by itself while the page is visible, and at once when the tab comes back
    useEffect(() => {
        const bump = () => {
            if (document.visibilityState === "visible") setTick((t) => t + 1);
        };
        const id = setInterval(bump, refreshMs);
        document.addEventListener("visibilitychange", bump);
        return () => {
            clearInterval(id);
            document.removeEventListener("visibilitychange", bump);
        };
    }, [refreshMs]);

    /** newPeriod: undefined = let the server say if a new person needs a decision, true = close the period then save, false = save and go on. */
    async function saveOwners(newPeriod?: boolean) {
        if (!draft) return;
        setBusy(true);
        setMsg(null);
        try {
            const owners = draft.rows.filter((r) => r.person.trim() || r.percent.trim()).map((r) => ({ person: r.person.trim(), percent: Number(r.percent) }));
            const r = await fetch("/api/mining/owners", {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ key: draft.key, owners, ...(newPeriod === undefined ? {} : { newPeriod }) }),
            });
            const j = (await r.json().catch(() => ({}))) as { error?: string; people?: string[] };
            if (r.status === 409 && j.error === "new-person") {
                setConfirmNew(j.people?.length ? j.people : ["a new person"]); // nothing was saved: ask first
                return;
            }
            if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
            setDraft(null);
            setConfirmNew(null);
            reload();
            setHistTick((t) => t + 1);
            setPeriodsTick((t) => t + 1);
        } catch (e) {
            setMsg((e as Error).message);
        } finally {
            setBusy(false);
        }
    }

    /** The "Start new period" button: closes the period now (after a second click that confirms it). */
    async function closePeriodNow() {
        setBusy(true);
        setMsg(null);
        try {
            const r = await fetch("/api/mining/periods", { method: "POST" });
            const j = (await r.json().catch(() => ({}))) as { error?: string; closed?: boolean };
            if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
            if (!j.closed) setMsg("Nothing to save yet: no work has been counted in this period.");
            setClosing(false);
            reload();
            setHistTick((t) => t + 1);
            setPeriodsTick((t) => t + 1);
        } catch (e) {
            setMsg((e as Error).message);
        } finally {
            setBusy(false);
        }
    }

    /** How much a person's share moved since the previous refresh, in percentage points. */
    const moved = (address: string, person: string) => {
        const before = prev?.addresses.find((a) => a.address === address)?.rows.find((r) => r.person === person)?.sharePct;
        const now = data?.addresses.find((a) => a.address === address)?.rows.find((r) => r.person === person)?.sharePct;
        return before === undefined || now === undefined ? 0 : now - before;
    };
    const canEdit = !readOnly && (data?.canEdit ?? false);

    if (error) return <p className="mt-6 text-xs text-amber-300">Could not load the reward split: {error}</p>;
    if (!data) return null;

    // one colour per person, the same everywhere on the page
    const names = [...new Set(data.addresses.flatMap((a) => a.workers.flatMap((w) => w.owners.map((o) => o.person))))];
    const col = (p: string) => (p === "Unassigned" ? GREY : PALETTE[Math.max(0, names.indexOf(p)) % PALETTE.length]);
    // people who only appear in a closed period (they may no longer own anything) get colours after the current ones, so nobody shares a colour by accident
    const pastNames = [...new Set(periods.flatMap((p) => p.rows.map((r) => r.person)))].filter((n) => n !== "Unassigned" && !names.includes(n));
    const colAll = (p: string) => {
        if (p === "Unassigned") return GREY;
        const i = names.indexOf(p);
        return PALETTE[(i >= 0 ? i : names.length + pastNames.indexOf(p)) % PALETTE.length];
    };
    const clock = new Date(data.asOf).toLocaleTimeString("en-GB", { timeZone: "Europe/London" });

    return (
        <section className="space-y-5">
            <style>{CSS}</style>
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="font-display text-3xl font-semibold leading-tight tracking-tight text-foreground">
                        Mining <span className="bg-gradient-to-r from-primary-strong to-accent bg-clip-text text-transparent">split</span>
                    </h1>
                    <p className="mt-1.5 max-w-xl text-sm text-muted">Who gets what if a block is found, from the work every miner has produced.</p>
                    <details className="mt-2 max-w-2xl text-xs text-muted">
                        <summary className="cursor-pointer text-primary-strong">How is this calculated?</summary>
                        <p className="mt-2">
                            Every hour the platform saves each worker&apos;s hashrate. A person&apos;s share is the work of each miner times that person&apos;s percentage of the miner, added up over the period, and divided by the work of all the
                            miners. All the miners are one group: a block found on any of the reward addresses is split this way, and a miner that moves keeps the work it has done. Work counts from the start of the current period: the first sample, or the moment a new person joined and everybody started again from zero.
                        </p>
                    </details>
                </div>
                <div className="flex items-center gap-2.5">
                    <span
                        className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs"
                        style={{ color: data.live ? "#9be3be" : "#e8bc70" }}
                        title={data.live ? "Hashrate read from the pools every few seconds while this page is open" : "The pools could not be read: showing the hourly samples"}
                    >
                        <span className={data.live ? "relative h-2 w-2 rounded-full bg-accent ms-ping" : "h-2 w-2 rounded-full bg-amber-400"} />
                        {data.live ? "Live" : "Samples only"} · {clock}
                    </span>
                    {actions}
                </div>
            </div>
            {msg && <p className="text-xs text-amber-300">{msg}</p>}

            {data.addresses.length === 0 && <Card className="p-4 text-sm text-muted">No data yet. The first hourly sample appears within an hour of adding a miner.</Card>}

            {data.addresses.map((a, ai) => {
                const people = [...a.rows].sort((x, y) => y.sharePct - x.sharePct);
                const maxThs = Math.max(...a.workers.map((w) => w.ths), 0.0001);
                const online = a.workers.filter((w) => w.ths >= 0.005).length;
                // a person's miners that produce something now (0.005 TH/s would read 0.00); the ones that are off keep only their past work
                const onlineOf = (p: string) => a.workers.filter((w) => w.ths >= 0.005 && (p === "Unassigned" ? w.owners.length === 0 : w.owners.some((o) => o.person === p))).length;
                return (
                    <div key={a.address} className="ms-rise overflow-hidden rounded-2xl border border-border bg-gradient-to-b from-surface-strong to-surface" style={vars({ "--d": `${ai * 0.08}s` })}>
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-white/[0.015] px-5 py-3.5">
                            <span className="inline-flex flex-wrap items-center gap-2 font-mono text-[13px] text-muted">
                                <span className="h-2 w-2 rounded-[3px] bg-primary" style={{ boxShadow: "0 0 12px #d6a24c" }} />
                                <b className="font-sans font-semibold text-foreground">All miners</b>
                                <span className="text-xs">{a.addresses.map(short).join(" · ")}</span>
                            </span>
                            <div className="flex flex-wrap gap-6">
                                <Kpi label="Hashrate now" unit="TH/s">
                                    <Num value={a.ths} fmt={(v) => v.toFixed(2)} />
                                </Kpi>
                                <Kpi label="Total work" unit="TH/s·h">
                                    <Num value={a.total} fmt={fmtWork} />
                                </Kpi>
                                <Kpi label="Miners online" unit={`/ ${a.workers.length}`}>
                                    <Num value={online} fmt={(v) => String(Math.round(v))} />
                                </Kpi>
                            </div>
                        </div>

                        <div className="space-y-6 px-5 py-5">
                            <div className="flex flex-wrap items-start gap-x-10 gap-y-6">
                                <div className="flex flex-wrap items-start justify-center gap-x-8 gap-y-6">
                                    <div>
                                        <Donut rows={people} color={col} ths={a.ths} ready={ready} />
                                        <p className="mt-2 text-center text-[11px] uppercase tracking-widest text-muted">Who owns the work</p>
                                    </div>
                                    <div>
                                        <MinerDonut miners={a.workers.map((w) => ({ key: w.key, name: w.name, ths: w.ths }))} ready={ready} />
                                        <p className="mt-2 text-center text-[11px] uppercase tracking-widest text-muted">What each miner produces</p>
                                    </div>
                                </div>
                                {people.length > 0 && (
                                    <div className="min-w-[300px] flex-1 self-center">
                                        <OverallTable
                                            rows={people}
                                            total={a.total}
                                            ths={a.ths}
                                            color={col}
                                            minersOf={onlineOf}
                                        />
                                    </div>
                                )}
                            </div>
                            <div>
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                                    <h3 className="text-[15px] font-semibold text-foreground">Who contributes</h3>
                                    <div className="flex flex-wrap items-center gap-2.5">
                                        <span className="text-xs text-muted">{a.periodStart ? `Share of the work since ${fmtStamp(a.periodStart)}` : "Share of all the work produced so far"}</span>
                                        {canEdit &&
                                            (closing ? (
                                                <span className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-primary-strong/40 bg-primary/5 px-3 py-1.5 text-xs" data-testid="close-period-confirm">
                                                    <span className="text-foreground">Save everybody&apos;s numbers in the table below and start from zero?</span>
                                                    <Button size="sm" disabled={busy} onClick={() => closePeriodNow()}>
                                                        Yes, start a new period
                                                    </Button>
                                                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => setClosing(false)}>
                                                        Cancel
                                                    </Button>
                                                </span>
                                            ) : (
                                                <Button variant="ghost" size="sm" onClick={() => setClosing(true)}>
                                                    Start new period
                                                </Button>
                                            ))}
                                    </div>
                                </div>
                                {people.length === 0 ? (
                                    <p className="text-xs text-muted">Waiting for the first samples.</p>
                                ) : (
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3" data-testid="person-cards">
                                        {people.map((r, i) => (
                                            <PersonCard key={r.person} r={r} color={col(r.person)} moved={moved(a.address, r.person)} moveKey={data.asOf} miners={onlineOf(r.person)} vals={hist[`${a.address}|${r.person}`] ?? []} ready={ready} delay={i * 0.07} />
                                        ))}
                                    </div>
                                )}
                                <p className="mt-3 text-xs text-muted">
                                    {a.periodStart
                                        ? "Work counts from the start of this period. Earlier periods are saved in the table at the bottom."
                                        : "Work counts from the first sample. When a new person joins, the period is saved in the table at the bottom and everybody starts from zero."}
                                </p>
                            </div>
                        </div>

                        <FlowCard workers={a.workers} color={col} poolLabel={(p) => POOL_LABEL[p] ?? p} />
                        {addrHist[a.address] && <EvolutionCard hist={addrHist[a.address]} color={col} />}
                        {addrHist[a.address] && <WeeklyCard hist={addrHist[a.address]} color={col} />}

                        <div className="px-5 pb-5">
                            {addrHist[a.address] && <AllMinersStats hist={addrHist[a.address]} />}
                            <div className="mb-3 mt-1.5 flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-[15px] font-semibold text-foreground">Miners</h3>
                                {online > 0 && online < a.workers.length && (
                                    <div className="inline-flex overflow-hidden rounded-xl border border-border text-xs" role="group" aria-label="Which miners to show">
                                        {[false, true].map((all) => (
                                            <button
                                                key={String(all)}
                                                type="button"
                                                aria-pressed={showOffline === all}
                                                onClick={() => setShowOffline(all)}
                                                className={`px-3 py-1.5 transition ${showOffline === all ? "bg-primary/15 font-semibold text-primary-strong" : "text-muted hover:text-foreground"}`}
                                            >
                                                {all ? `All (${a.workers.length})` : `Online (${online})`}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                            <div className="grid gap-2.5">
                                {a.workers.filter((w) => showOffline || online === 0 || w.ths >= 0.005).map((w, wi) => (
                                    <div key={w.key} className="ms-rise rounded-[14px] border border-border bg-surface-strong px-3.5 py-3 transition hover:border-border-strong" style={vars({ "--d": `${wi * 0.06}s` })}>
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            aria-expanded={openKeys.has(w.key)}
                                            aria-label={`${w.name}: ${openKeys.has(w.key) ? "hide" : "show"} statistics`}
                                            className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-2.5 lg:gap-x-5"
                                            onClick={() => toggleOpen(w.key)}
                                            onKeyDown={(e) => {
                                                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                                                    e.preventDefault();
                                                    toggleOpen(w.key);
                                                }
                                            }}
                                        >
                                            <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 text-muted transition-transform duration-200" style={{ transform: openKeys.has(w.key) ? "rotate(90deg)" : "none" }} aria-hidden="true">
                                                <path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                            </svg>
                                            <span className={`h-[9px] w-[9px] shrink-0 rounded-full ${w.ths >= 0.005 ? "bg-accent ms-dot-on" : "bg-faint"}`} />
                                            <div className="flex min-w-[9.5rem] flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 lg:flex-none lg:flex-nowrap">
                                                <b className="text-sm font-semibold text-foreground">{w.name}</b>
                                                <span className="rounded-full border border-border px-2 text-[11px] text-muted">{POOL_LABEL[w.pool] ?? w.pool}</span>
                                                {a.addresses.length > 1 && <span className="font-mono text-[11px] text-muted">…{w.key.split(":")[1].slice(-6)}</span>}
                                            </div>
                                            {w.best ? (
                                                <span className="order-2 text-xs text-muted lg:order-none" title="Highest share difficulty this miner has ever reached">
                                                    Best ever <b className="font-mono font-semibold text-[#f7931a]">{fmtDiff(w.best)}</b>
                                                </span>
                                            ) : null}
                                            <div className="order-1 w-full lg:order-none lg:w-auto lg:min-w-[11rem] lg:flex-1">
                                                <div className="mb-1.5 flex justify-between text-xs text-muted">
                                                    <span>Now</span>
                                                    <b className="font-mono font-medium text-foreground">
                                                        <Num value={w.ths} fmt={fmtTh} /> TH/s
                                                    </b>
                                                </div>
                                                <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                                                    <div className="h-full rounded-full transition-[width] duration-[900ms] ease-out" style={{ width: ready ? `${(w.ths / maxThs) * 100}%` : "0%", background: "linear-gradient(90deg,#9a7430,#d6a24c)", boxShadow: "0 0 12px #d6a24c" }} />
                                                </div>
                                            </div>
                                            <div className="order-3 ml-auto text-xs text-muted lg:order-none lg:ml-0">
                                                Work{" "}
                                                <b className="font-mono font-medium text-foreground">
                                                    <Num value={w.work} fmt={fmtWork} />
                                                </b>{" "}
                                                TH/s·h
                                            </div>
                                            {/* Below lg: owners and Edit share the last row. From lg up the wrapper disappears and they sit in the single row. */}
                                            <div className="order-4 flex w-full items-center justify-between gap-2 lg:contents">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {w.owners.length === 0 ? (
                                                        <span className="rounded-full border border-dashed border-primary-strong/50 px-2.5 py-0.5 text-xs text-primary-strong">Not set</span>
                                                    ) : (
                                                        w.owners.map((o) => (
                                                            <span
                                                                key={o.person}
                                                                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
                                                                style={{ color: col(o.person), background: `color-mix(in srgb, ${col(o.person)} 14%, transparent)`, borderColor: `color-mix(in srgb, ${col(o.person)} 28%, transparent)` }}
                                                            >
                                                                {o.person} <b>{o.percent}%</b>
                                                            </span>
                                                        ))
                                                    )}
                                                </div>
                                                {canEdit && draft?.key !== w.key && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        className="-my-1.5 -mr-3 shrink-0 lg:my-0 lg:mr-0"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setDraft({ key: w.key, rows: w.owners.length ? w.owners.map((o) => ({ person: o.person, percent: String(o.percent) })) : [{ person: "", percent: "100" }] });
                                                        }}
                                                    >
                                                        Edit
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                        {draft?.key === w.key && (
                                            <div className="ms-rise mt-3 space-y-1.5 border-t border-border pt-3">
                                                {draft.rows.map((r, i) => (
                                                    <div key={i} className="flex items-center gap-1.5">
                                                        <input
                                                            className="w-36 rounded-[9px] border border-border-strong bg-background px-2.5 py-1.5 text-[13px] outline-none focus:border-primary"
                                                            placeholder="Name"
                                                            value={r.person}
                                                            onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === i ? { ...x, person: e.target.value } : x)) })}
                                                        />
                                                        <input
                                                            className="w-[70px] rounded-[9px] border border-border-strong bg-background px-2.5 py-1.5 text-right text-[13px] outline-none focus:border-primary"
                                                            placeholder="%"
                                                            inputMode="decimal"
                                                            value={r.percent}
                                                            onChange={(e) => setDraft({ ...draft, rows: draft.rows.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)) })}
                                                        />
                                                        <span className="text-xs text-muted">%</span>
                                                        <button className="px-1.5 text-lg text-muted hover:text-rose-400" aria-label="Remove owner" onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })}>
                                                            ×
                                                        </button>
                                                    </div>
                                                ))}
                                                {confirmNew ? (
                                                    <div className="mt-1 rounded-xl border border-primary-strong/40 bg-primary/5 p-3 text-xs" data-testid="new-person-confirm">
                                                        <p className="text-foreground">
                                                            <b>{confirmNew.join(", ")}</b> {confirmNew.length > 1 ? "are new owners" : "is a new owner"} in this group.
                                                        </p>
                                                        <p className="mt-1 text-muted">
                                                            Close the current period? What everybody has now (percentages and work) is saved in the table at the bottom of the page and everybody starts from zero, so the new person does not start behind.
                                                            If you only retyped a name, save without closing.
                                                        </p>
                                                        <div className="mt-2 flex flex-wrap gap-2">
                                                            <Button size="sm" disabled={busy} onClick={() => saveOwners(true)}>
                                                                Close period and save
                                                            </Button>
                                                            <Button variant="ghost" size="sm" disabled={busy} onClick={() => saveOwners(false)}>
                                                                Save without closing
                                                            </Button>
                                                            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmNew(null)}>
                                                                Back
                                                            </Button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-wrap gap-2 pt-1">
                                                        <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { person: "", percent: "" }] })}>
                                                            + Owner
                                                        </Button>
                                                        <Button size="sm" disabled={busy} onClick={() => saveOwners()}>
                                                            Save
                                                        </Button>
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => {
                                                                setDraft(null);
                                                                setConfirmNew(null);
                                                            }}
                                                        >
                                                            Cancel
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {openKeys.has(w.key) && <MinerPanel w={w} color={col} historyUrl={historyUrl} pts={histCache[w.key]} onLoaded={onLoaded} onLocked={onLocked} />}
                                    </div>
                                ))}
                            </div>
                            {!showOffline && online > 0 && online < a.workers.length && (
                                <p className="mt-2.5 text-xs text-muted">{a.workers.length - online} offline hidden. Their past work still counts in the split.</p>
                            )}
                        </div>
                    </div>
                );
            })}

            {data.addresses.length > 0 && (
                <div className="ms-rise overflow-hidden rounded-2xl border border-border bg-gradient-to-b from-surface-strong to-surface" data-testid="past-periods">
                    <div className="border-b border-border bg-white/[0.015] px-5 py-3.5">
                        <h3 className="text-[15px] font-semibold text-foreground">Past periods</h3>
                        <p className="mt-0.5 text-xs text-muted">Each time a new person joined, what everybody had was saved here and the count started again from zero.</p>
                    </div>
                    {periods.length === 0 ? (
                        <p className="px-5 py-4 text-xs text-muted">No closed periods yet.</p>
                    ) : (
                        <div className="overflow-x-auto px-5 py-3">
                            <table className="w-full min-w-[560px] text-left">
                                <thead>
                                    <tr className="text-[10px] uppercase tracking-wider text-muted">
                                        <th className="py-1.5 pr-4 font-medium">Period</th>
                                        <th className="py-1.5 pr-4 font-medium">Total work</th>
                                        <th className="py-1.5 font-medium">Split at the end</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/5">
                                    {periods.map((p) => {
                                        const rows = [...p.rows].sort((x, y) => y.sharePct - x.sharePct);
                                        return (
                                            <tr key={p.id} className="align-top" data-testid="period-row">
                                                <td className="py-3 pr-4 text-xs text-muted">
                                                    <div className="text-foreground">{fmtStamp(p.startedAt)}</div>
                                                    <div>→ {fmtStamp(p.endedAt)}</div>
                                                </td>
                                                <td className="py-3 pr-4 font-mono text-xs text-foreground">{fmtWork(p.total)} TH/s·h</td>
                                                <td className="py-3">
                                                    <div className="flex h-1.5 w-full min-w-[160px] max-w-[320px] overflow-hidden rounded-full bg-white/[0.06]">
                                                        {rows.map((r) => (
                                                            <span key={r.person} style={{ width: `${r.sharePct}%`, background: colAll(r.person) }} />
                                                        ))}
                                                    </div>
                                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                                        {rows.map((r) => (
                                                            <span
                                                                key={r.person}
                                                                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs"
                                                                style={{ color: colAll(r.person), background: `color-mix(in srgb, ${colAll(r.person)} 14%, transparent)`, borderColor: `color-mix(in srgb, ${colAll(r.person)} 28%, transparent)` }}
                                                            >
                                                                {r.person} <b>{r.sharePct.toFixed(1)}%</b> <span className="opacity-70">· {fmtWork(r.work)}</span>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {data.addresses.length > 0 && <LastBlocks addresses={data.addresses.flatMap((x) => x.addresses)} ths={data.addresses.reduce((s, x) => s + x.ths, 0)} hist={addrHist[data.addresses[0].address]} found={data.found ?? []} />}
        </section>
    );
}
