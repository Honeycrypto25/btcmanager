"use client";

import { useState } from "react";

interface Point {
    at: string;
    usd: number;
    paid: number;
    avg: number;
}

type Mode = "day" | "week" | "month";
const MODES: { key: Mode; label: string; note: string }[] = [
    { key: "day", label: "Zile", note: "ultimele 30 de zile" },
    { key: "week", label: "Săptămâni", note: "ultimele 26 de săptămâni" },
    { key: "month", label: "Luni", note: "toate lunile" },
];

const usd = (n: number, digits = 2) => `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ro-RO", { ...opts, timeZone: "Europe/Bucharest" }).format(new Date(iso));

/** The calendar day (yyyy-mm-dd, Romanian time) a purchase falls in, moved back to the start of its week or month. */
function bucketOf(iso: string, mode: Mode): string {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(new Date(iso));
    if (mode === "day") return day;
    if (mode === "month") return `${day.slice(0, 7)}-01`;
    const t = new Date(`${day}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); // Monday
    return t.toISOString().slice(0, 10);
}

/** One point per day, week or month: money spent, average price paid in it, and the running average at its end. */
function group(points: Point[], mode: Mode): Point[] {
    const map = new Map<string, { usd: number; btc: number; avg: number }>();
    for (const p of points) {
        const key = bucketOf(p.at, mode);
        const g = map.get(key) ?? { usd: 0, btc: 0, avg: p.avg };
        g.usd += p.usd;
        g.btc += p.usd / p.paid;
        g.avg = p.avg; // points come oldest first, so the last one wins
        map.set(key, g);
    }
    const all = [...map].map(([key, g]) => ({ at: `${key}T12:00:00Z`, usd: g.usd, paid: g.usd / g.btc, avg: g.avg }));
    if (mode === "month") return all;
    const newest = points.length ? Date.parse(points[points.length - 1].at) : 0;
    const oldest = newest - (mode === "day" ? 30 : 26 * 7) * 86_400_000;
    return all.filter((p) => Date.parse(p.at) > oldest);
}

/** cbBTC purchases by day, week or month: average price paid (dots), running average (orange line) and amount spent (bars). */
export default function PriceHistory({ points: purchases, now }: { points: Point[]; now: number | null }) {
    const [mode, setMode] = useState<Mode>("day");
    const points = group(purchases, mode);
    const when = (iso: string) => fmt(iso, mode === "month" ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" });
    const all = [...points.flatMap((p) => [p.paid, p.avg]), ...(now ? [now] : [])];
    const span = Math.max(...all) - Math.min(...all);
    const pad = Math.max(span * 0.2, Math.max(...all, 1) * 0.005);
    const lo = Math.min(...all) - pad;
    const hi = Math.max(...all) + pad;
    const [left, right, top, bottom] = [56, 590, 12, 150]; // price area
    const x = (i: number) => (points.length === 1 ? (left + right) / 2 : left + 14 + (i / (points.length - 1)) * (right - left - 28));
    const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
    const maxUsd = Math.max(...points.map((p) => p.usd), 0.01);
    const barW = Math.max(3, Math.min(34, (right - left) / points.length - 6));
    const line = (key: "paid" | "avg") => points.map((p, i) => `${x(i)},${y(p[key])}`).join(" ");
    const labelled = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);

    return (
        <section className="rise rounded-2xl border border-border bg-surface p-5" style={{ animationDelay: ".03s" }}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">Achiziții cbBTC</h2>
                <p className="text-[11px] text-muted">
                    <span className="text-foreground">● preț plătit</span> · <span className="text-[#f7931a]">— preț mediu</span> · <span className="text-emerald-400">┄ preț acum</span> · ▮ USD investiți
                </p>
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-3">
                <div className="inline-flex overflow-hidden rounded-xl border border-border text-xs" role="group" aria-label="Gruparea achizițiilor">
                    {MODES.map((m) => (
                        <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)} className={`px-3 py-1.5 transition ${mode === m.key ? "bg-primary/15 font-semibold text-primary-strong" : "text-muted hover:text-foreground"}`}>
                            {m.label}
                        </button>
                    ))}
                </div>
                <span className="text-[11px] text-muted">{MODES.find((m) => m.key === mode)?.note}</span>
            </div>
            {points.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">Graficul apare după prima cumpărare.</p>
            ) : (
                <svg viewBox="0 0 600 220" className="w-full" role="img" aria-label="Achizițiile de cbBTC, prețul plătit și prețul mediu">
                    {[0, 0.5, 1].map((k) => {
                        const v = lo + (hi - lo) * k;
                        return (
                            <g key={k}>
                                <line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,0.07)" />
                                <text x={left - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#8c8a80">
                                    {usd(v, 0)}
                                </text>
                            </g>
                        );
                    })}
                    {now ? <line x1={left} x2={right} y1={y(now)} y2={y(now)} stroke="#34d399" strokeWidth="1" strokeDasharray="4 4" /> : null}
                    <polyline points={line("paid")} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
                    <polyline points={line("avg")} fill="none" stroke="#f7931a" strokeWidth="2.5" strokeLinejoin="round" />
                    {points.map((p, i) => (
                        <g key={p.at}>
                            <title>{`${when(p.at)} · ${usd(p.usd)} la ${usd(p.paid, 0)} · medie ${usd(p.avg, 0)}`}</title>
                            <rect x={x(i) - barW / 2} y={200 - (p.usd / maxUsd) * 36} width={barW} height={(p.usd / maxUsd) * 36} rx="2" fill="rgba(247,147,26,0.35)" />
                            <circle cx={x(i)} cy={y(p.paid)} r="4" fill="#efece3" />
                            {points.length === 1 && <circle cx={x(i)} cy={y(p.avg)} r="7" fill="none" stroke="#f7931a" strokeWidth="2" />}
                            {labelled.has(i) && (
                                <text x={x(i)} y={214} textAnchor={points.length === 1 ? "middle" : i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"} fontSize="10" fill="#8c8a80">
                                    {when(p.at)}
                                </text>
                            )}
                        </g>
                    ))}
                </svg>
            )}
        </section>
    );
}
