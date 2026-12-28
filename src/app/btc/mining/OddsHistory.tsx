"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BLOCK_SECONDS, chance, compact, oneIn, tickets } from "@/lib/mining/odds";
import type { AddrHist } from "./MiningCharts";

/**
 * How our odds changed over time. Nothing is stored for it: it is worked out from the hourly hashrate samples the page has
 * already loaded and from the network's difficulty adjustments (mempool.space).
 */

export type Metric = "tickets" | "block" | "day" | "year";

const TITLES: Record<Metric, string> = { tickets: "Our tickets per 10 min block", block: "Chance per 10 min block", day: "Chance per day", year: "Chance per year" };
const SECONDS: Record<Exclude<Metric, "tickets">, number> = { block: BLOCK_SECONDS, day: 86_400, year: 31_536_000 };
/** Longer ranges average several hours into one point, so a line stays readable on a phone. */
const RANGES = [
    { label: "24h", hours: 24, step: 1 },
    { label: "7d", hours: 168, step: 1 },
    { label: "30d", hours: 720, step: 6 },
    { label: "12 weeks", hours: 2016, step: 24 },
];
const HOUR = 3_600_000;
const COLOR = "#f7931a";

type Adjustment = { at: number; difficulty: number };
let adjustments: Promise<Adjustment[]> | null = null;
/** The difficulty changes of the last 6 months, oldest first. Asked once per page load; a failure is asked again next time. */
function loadAdjustments(): Promise<Adjustment[]> {
    adjustments ??= (async () => {
        const r = await fetch("https://mempool.space/api/v1/mining/difficulty-adjustments/6m");
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const rows = (await r.json()) as [number, number, number, number][]; // [unix s, height, difficulty, change]
        const list = rows.map((x) => ({ at: x[0] * 1000, difficulty: x[2] })).filter((x) => x.at > 0 && x.difficulty > 0);
        if (!list.length) throw new Error("no difficulty adjustments");
        return list.sort((a, b) => a.at - b.at);
    })();
    adjustments.catch(() => (adjustments = null));
    return adjustments;
}

export default function OddsHistory({ metric, hist, difficulty }: { metric: Metric; hist: AddrHist | undefined; difficulty: number }) {
    const [range, setRange] = useState(RANGES[1]);
    const [steps, setSteps] = useState<Adjustment[] | "failed" | null>(null);
    const [hover, setHover] = useState<number | null>(null);
    const [width, setWidth] = useState(0);
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let stopped = false;
        loadAdjustments()
            .then((s) => !stopped && setSteps(s))
            .catch(() => !stopped && setSteps("failed"));
        return () => {
            stopped = true;
        };
    }, []);
    useEffect(() => {
        if (!box.current) return;
        const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
        ro.observe(box.current);
        return () => ro.disconnect();
    }, []);

    const points = useMemo(() => {
        if (!hist?.persons.length) return [];
        const n = hist.ths[hist.persons[0]].length;
        const out: { t: number; v: number }[] = [];
        // whole groups, counted back from the newest hour
        for (let end = n; end > Math.max(0, n - range.hours); end -= range.step) {
            const from = Math.max(0, end - range.step);
            let sum = 0;
            for (let i = from; i < end; i++) {
                const ths = hist.persons.reduce((s, p) => s + hist.ths[p][i], 0);
                const t = hist.t0 + i * HOUR;
                const d = (Array.isArray(steps) ? (steps.findLast((s) => s.at <= t) ?? steps[0]).difficulty : 0) || difficulty;
                sum += metric === "tickets" ? tickets(ths, BLOCK_SECONDS) : chance(ths, SECONDS[metric], d);
            }
            out.unshift({ t: hist.t0 + (end - 1) * HOUR, v: sum / (end - from) });
        }
        return out;
    }, [hist, range, steps, difficulty, metric]);

    const fmt = (v: number) => (metric === "tickets" ? compact(v) : v > 0 ? oneIn(v) : "no hashrate");
    const axis = (v: number) => (v <= 0 ? "0" : metric === "tickets" ? compact(v, true) : `1 in ${compact(1 / v, true)}`);
    const time = (t: number, full: boolean) =>
        new Date(t).toLocaleString("en-GB", { timeZone: "Europe/London", ...(full || range.hours > 24 ? { day: "numeric", month: "short" } : {}), ...((full && range.step < 24) || range.hours === 24 ? { hour: "2-digit", minute: "2-digit" } : {}) });

    const H = 170, left = 64, right = 8, top = 10, bottom = 24;
    const max = Math.max(...points.map((p) => p.v), 0) * 1.1;
    const x = (i: number) => left + (i / Math.max(1, points.length - 1)) * (width - left - right);
    const y = (v: number) => H - bottom - (v / (max || 1)) * (H - top - bottom);
    const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
    const shown = hover !== null && hover < points.length ? hover : points.length - 1;
    const point = points[shown];
    const move = (e: React.PointerEvent<SVGSVGElement>) => {
        const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
        setHover(Math.max(0, Math.min(points.length - 1, Math.round(((px - left) / Math.max(1, width - left - right)) * (points.length - 1)))));
    };

    return (
        <div className="mt-2 rounded-xl border border-border bg-surface px-3 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-foreground">{TITLES[metric]}</h3>
                <div className="inline-flex overflow-hidden rounded-xl border border-border text-xs" role="group" aria-label="History period">
                    {RANGES.map((r) => (
                        <button
                            key={r.label}
                            type="button"
                            aria-pressed={r === range}
                            onClick={() => {
                                setRange(r);
                                setHover(null);
                            }}
                            className={`px-2.5 py-1.5 transition ${r === range ? "bg-primary/15 font-semibold text-primary-strong" : "text-muted hover:text-foreground"}`}
                        >
                            {r.label}
                        </button>
                    ))}
                </div>
            </div>
            <div ref={box}>
                {!hist ? (
                    <p className="py-6 text-center text-sm text-muted">The hourly history is not loaded yet.</p>
                ) : points.length < 2 ? (
                    <p className="py-6 text-center text-sm text-muted">Not enough hourly samples in this period yet.</p>
                ) : metric !== "tickets" && steps === null ? (
                    <p className="py-6 text-center text-sm text-muted">Loading the difficulty history…</p>
                ) : (
                    <>
                        <p className="mt-2 text-xs text-muted" aria-live="polite">
                            <b className="font-mono text-sm text-foreground">{fmt(point.v)}</b> · {time(point.t, true)}
                        </p>
                        {width > 0 && (
                            <svg width={width} height={H} className="mt-1 block touch-pan-y text-muted" role="img" aria-label={`${TITLES[metric]}, last ${range.label}. Latest: ${fmt(points[points.length - 1].v)}`} onPointerDown={move} onPointerMove={move} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
                                {(max > 0 ? [0, max / 2, max] : [0]).map((v) => (
                                    <g key={v}>
                                        <line x1={left} x2={width - right} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.07)" />
                                        <text x={left - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="currentColor">{axis(v)}</text>
                                    </g>
                                ))}
                                <path d={`${line}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} fill={COLOR} fillOpacity={0.12} />
                                <path d={line} fill="none" stroke={COLOR} strokeWidth={2} strokeLinejoin="round" />
                                {hover !== null && <line x1={x(shown)} x2={x(shown)} y1={top} y2={H - bottom} stroke="rgba(255,255,255,.3)" />}
                                <circle cx={x(shown)} cy={y(point.v)} r={4} fill={COLOR} stroke="#111" strokeWidth={2} />
                                <text x={left} y={H - 6} fontSize="10" fill="currentColor">{time(points[0].t, false)}</text>
                                <text x={width - right} y={H - 6} textAnchor="end" fontSize="10" fill="currentColor">{time(points[points.length - 1].t, false)}</text>
                            </svg>
                        )}
                        <p className="mt-1 text-[11px] text-muted">
                            Higher is better. From our hourly hashrate{metric === "tickets" ? "" : steps === "failed" ? " and today's difficulty (the difficulty history did not load)" : " and the network difficulty at that time"}
                            {range.step > 1 ? `, averaged over ${range.step} hours` : ""}.
                        </p>
                    </>
                )}
            </div>
        </div>
    );
}
