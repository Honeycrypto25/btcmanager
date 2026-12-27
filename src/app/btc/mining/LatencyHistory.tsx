"use client";

import React, { useEffect, useRef, useState } from "react";
import { COUNTRIES, type HistoryPoint } from "@/lib/mining/latency";

/** Latency of one pool over time, one line per country. */

// checked for colour-blind separation and contrast on the site's dark surface
const COLORS = { RO: "#d97b0f", GB: "#2a9fd8" } as const;
const RANGES = [
    { label: "24h", days: 1 },
    { label: "7d", days: 7 },
    { label: "30d", days: 30 },
];
const H = 200;
const LEFT = 40;
const TOP = 10;
const BOTTOM = 172;
const HOUR = 3_600_000;

const fmt = (ms: number) => `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;

export default function LatencyHistory({ pool, version }: { pool: string; version: number }) {
    const [days, setDays] = useState(7);
    const [points, setPoints] = useState<HistoryPoint[] | null>(null);
    const [error, setError] = useState(false);
    const [at, setAt] = useState<number | null>(null);
    // drawn at the real width, so the text keeps its size on a phone
    const frame = useRef<HTMLDivElement>(null);
    const [W, setW] = useState(640);
    const RIGHT = W - 8;
    useEffect(() => {
        if (!frame.current) return;
        const watch = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
        watch.observe(frame.current);
        return () => watch.disconnect();
    }, []);

    useEffect(() => {
        let stopped = false;
        fetch(`/api/mining/latency?pool=${encodeURIComponent(pool)}&days=${days}`, { cache: "no-store" })
            .then(async (r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = (await r.json()) as { points: HistoryPoint[] };
                if (stopped) return;
                setPoints(j.points);
                setAt(null);
                setError(false);
            })
            .catch(() => !stopped && setError(true));
        return () => {
            stopped = true;
        };
    }, [pool, days, version]);

    const list = points ?? [];
    const series = COUNTRIES.map((c, i) => ({ ...c, color: COLORS[c.code], values: list.flatMap((p) => (p[i + 1] === null ? [] : [{ t: p[0], v: p[i + 1] as number }])) }));
    const values = series.flatMap((s) => s.values.map((x) => x.v));
    const t0 = list[0]?.[0] ?? 0;
    const t1 = list[list.length - 1]?.[0] ?? 1;
    const peak = Math.max(...values, 1);
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 5000, 20000].find((s) => peak / s <= 4) ?? 20000;
    const max = Math.ceil((peak * 1.05) / step) * step;
    const x = (t: number) => LEFT + ((t - t0) / Math.max(1, t1 - t0)) * (RIGHT - LEFT);
    const y = (v: number) => BOTTOM - (v / max) * (BOTTOM - TOP);
    const path = (v: { t: number; v: number }[]) => v.map((p, i) => `${i === 0 || p.t - v[i - 1].t > 3 * HOUR ? "M" : "L"}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
    const when = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const hover = at === null ? null : list[at];

    function move(e: React.PointerEvent<SVGSVGElement>) {
        const box = e.currentTarget.getBoundingClientRect();
        const px = ((e.clientX - box.left) / box.width) * W;
        let best = 0;
        list.forEach((p, i) => {
            if (Math.abs(x(p[0]) - px) < Math.abs(x(list[best][0]) - px)) best = i;
        });
        setAt(best);
    }
    function key(e: React.KeyboardEvent) {
        const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!by) return;
        e.preventDefault();
        setAt((i) => Math.min(list.length - 1, Math.max(0, (i ?? list.length) + by)));
    }

    return (
        <figure className="relative">
            <div ref={frame} className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-4 text-xs text-muted">
                    {series.map((s) => (
                        <span key={s.code} className="flex items-center gap-1.5">
                            <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} />
                            {s.name}
                        </span>
                    ))}
                </div>
                <div className="inline-flex overflow-hidden rounded-xl border border-border text-xs" role="group" aria-label="History period">
                    {RANGES.map((r) => (
                        <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => setDays(r.days)} className={`px-3 py-1.5 transition ${days === r.days ? "bg-primary/15 font-semibold text-primary-strong" : "text-muted hover:text-foreground"}`}>
                            {r.label}
                        </button>
                    ))}
                </div>
            </div>
            {error ? (
                <p className="mt-4 text-sm text-red-400">Could not load the history.</p>
            ) : !points ? (
                <p className="mt-4 text-sm text-muted">Loading history…</p>
            ) : list.length < 2 || !values.length ? (
                <p className="mt-4 text-sm text-muted">Not enough tests in this period yet. A new one is added every hour.</p>
            ) : (
                <>
                    <div className="relative mt-3">
                        <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y" role="img" aria-label="Latency from Romania and the UK over time. Use the left and right arrow keys to read each test." tabIndex={0} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
                            {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((v) => (
                                <g key={v}>
                                    <line x1={LEFT} x2={RIGHT} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.07)" />
                                    <text x={LEFT - 6} y={y(v) + 3.5} textAnchor="end" fontSize="11" fill="#8c8a80">
                                        {v}
                                    </text>
                                </g>
                            ))}
                            {series.map((s) => (
                                <path key={s.code} d={path(s.values)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                            ))}
                            {hover && (
                                <>
                                    <line x1={x(hover[0])} x2={x(hover[0])} y1={TOP} y2={BOTTOM} stroke="rgba(255,255,255,0.3)" />
                                    {series.map((s, i) => hover[i + 1] !== null && <circle key={s.code} cx={x(hover[0])} cy={y(hover[i + 1] as number)} r="4" fill={s.color} stroke="#121210" strokeWidth="2" />)}
                                </>
                            )}
                            <text x={LEFT} y={H - 8} fontSize="11" fill="#8c8a80">
                                {when(t0)}
                            </text>
                            <text x={RIGHT} y={H - 8} textAnchor="end" fontSize="11" fill="#8c8a80">
                                {when(t1)}
                            </text>
                        </svg>
                        {hover && (
                            <div
                                role="status"
                                className="pointer-events-none absolute top-0 rounded-lg border border-border bg-background px-3 py-2 text-xs shadow-lg"
                                style={x(hover[0]) > W / 2 ? { right: `${100 - (x(hover[0]) / W) * 100 + 2}%` } : { left: `${(x(hover[0]) / W) * 100 + 2}%` }}
                            >
                                {series.map((s, i) => (
                                    <p key={s.code} className="flex items-center gap-2 whitespace-nowrap">
                                        <span className="h-0.5 w-3 rounded-full" style={{ background: s.color }} />
                                        <b className="font-mono text-foreground">{hover[i + 1] === null ? "no answer" : fmt(hover[i + 1] as number)}</b>
                                        <span className="text-muted">{s.name}</span>
                                    </p>
                                ))}
                                <p className="mt-1 whitespace-nowrap text-muted">{when(hover[0])}</p>
                            </div>
                        )}
                    </div>
                    <figcaption className="mt-1 text-xs text-muted">
                        {series
                            .filter((s) => s.values.length)
                            .map((s) => {
                                const v = s.values.map((p) => p.v);
                                return `${s.name}: average ${fmt(v.reduce((a, b) => a + b, 0) / v.length)}, lowest ${fmt(Math.min(...v))}, highest ${fmt(Math.max(...v))}`;
                            })
                            .join(". ")}
                        .
                    </figcaption>
                </>
            )}
        </figure>
    );
}
