"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { AddressView, FoundBlock } from "@/lib/mining/split";

/** The top of the Mining page: only the miners that are online now, their odds of finding a block and their history. */

interface Miner {
    id: string;
    name: string;
    pool: string;
    ths: number;
    best: number;
    /** Keys of this miner on every pool it has used, so its history stays in one piece. */
    keys: string[];
}
interface Data {
    miners: Miner[];
    found: FoundBlock[];
}

const POOLS: Record<string, string> = { de: "ckpool DE", fr: "ckpool FR", eu: "ckpool EU", ck: "ckpool", st: "ckpool", at: "AtlasPool", pp: "public-pool.io", ms: "Mineshop", md: "Mineshop DE" };
const COLORS = ["#f7931a", "#34d399", "#38bdf8", "#a78bfa", "#f472b6", "#facc15"];
const RANGES = [
    { label: "24h", days: 1 },
    { label: "7d", days: 7 },
    { label: "30d", days: 30 },
    { label: "4 months", days: 120 },
];
const PERIODS = [
    { label: "Today", s: 86_400 },
    { label: "This week", s: 604_800 },
    { label: "This month", s: 2_592_000 },
    { label: "This year", s: 31_536_000 },
    { label: "5 years", s: 157_680_000 },
];

const chance = (ths: number, seconds: number, difficulty: number) => -Math.expm1((-ths * 1e12 * seconds) / (difficulty * 4294967296));
const oneIn = (p: number) => (p > 0 ? `1 in ${Math.round(1 / p).toLocaleString("en-US")}` : "–");
const short = (d: number) => {
    const u = ["", "K", "M", "G", "T", "P"];
    let i = 0;
    while (d >= 1000 && i < u.length - 1) {
        d /= 1000;
        i++;
    }
    return `${d >= 100 ? d.toFixed(0) : d.toFixed(2)}${u[i]}`;
};
const panel = "rise rounded-2xl border border-border bg-surface p-5";
const segment = (on: boolean) => `px-3 py-1.5 transition ${on ? "bg-primary/15 font-semibold text-primary-strong" : "text-muted hover:text-foreground"}`;

/** Runs `load` now and every minute while the tab is on screen. */
function usePoll(load: () => void) {
    useEffect(() => {
        let timer: ReturnType<typeof setInterval> | undefined;
        const sync = () => {
            clearInterval(timer);
            if (document.hidden) return;
            load();
            timer = setInterval(load, 60_000);
        };
        sync();
        document.addEventListener("visibilitychange", sync);
        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", sync);
        };
    }, [load]);
}

function toData(j: { addresses: AddressView[]; found?: FoundBlock[] }): Data {
    const miners: Miner[] = [];
    for (const a of j.addresses) {
        // one row per miner name: the same machine may still be listed on the pool it has just left
        for (const name of new Set(a.workers.map((w) => w.name))) {
            const same = a.workers.filter((w) => w.name === name).sort((x, y) => y.ths - x.ths);
            const ths = same.reduce((s, w) => s + w.ths, 0);
            if (!(ths >= 0.005)) continue;
            miners.push({ id: same[0].key, name, pool: same[0].pool, ths, best: same[0].best, keys: same.map((w) => w.key) });
        }
    }
    return { miners: miners.sort((a, b) => b.ths - a.ths), found: j.found ?? [] };
}

function History({ miners }: { miners: Miner[] }) {
    const [days, setDays] = useState(1);
    const [series, setSeries] = useState<{ name: string; points: [number, number][] }[] | null>(null);
    const wanted = JSON.stringify(miners.map((m) => [m.name, m.keys]));

    useEffect(() => {
        let stopped = false;
        const list = JSON.parse(wanted) as [string, string[]][];
        Promise.all(
            list.map(async ([name, keys]) => {
                const byHour = new Map<number, number>();
                for (const key of keys) {
                    const r = await fetch(`/api/mining/split/history?key=${encodeURIComponent(key)}&days=${days}`, { cache: "no-store" });
                    if (!r.ok) continue;
                    for (const [t, v] of ((await r.json()) as { points: [number, number][] }).points) byHour.set(t, (byHour.get(t) ?? 0) + v);
                }
                return { name, points: [...byHour].sort((a, b) => a[0] - b[0]) };
            })
        )
            .then((s) => !stopped && setSeries(s))
            .catch(() => !stopped && setSeries([]));
        return () => {
            stopped = true;
        };
    }, [wanted, days]);

    const all = (series ?? []).flatMap((s) => s.points);
    const t0 = Math.min(...all.map((p) => p[0]));
    const t1 = Math.max(...all.map((p) => p[0]));
    const max = Math.max(...all.map((p) => p[1]), 0.1) * 1.15;
    const x = (t: number) => 44 + ((t - t0) / Math.max(1, t1 - t0)) * 548;
    const y = (v: number) => 160 - (v / max) * 148;
    const path = (points: [number, number][]) => points.map((p, i) => `${i === 0 || p[0] - points[i - 1][0] > 2 * 3_600_000 ? "M" : "L"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("");
    const when = (t: number) => new Date(t).toLocaleString("en-GB", days === 1 ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });

    return (
        <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">History · online miners</h2>
                <div className="inline-flex overflow-hidden rounded-xl border border-border text-xs" role="group" aria-label="History period">
                    {RANGES.map((r) => (
                        <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => setDays(r.days)} className={segment(days === r.days)}>
                            {r.label}
                        </button>
                    ))}
                </div>
            </div>
            {!series ? (
                <p className="mt-4 text-sm text-muted">Loading history…</p>
            ) : all.length < 2 ? (
                <p className="mt-4 text-sm text-muted">Not enough hourly samples in this period yet.</p>
            ) : (
                <svg viewBox="0 0 600 180" className="mt-3 w-full" role="img" aria-label="Hourly hashrate of each online miner">
                    {[0, 0.5, 1].map((k) => (
                        <g key={k}>
                            <line x1="44" x2="592" y1={y(max * k)} y2={y(max * k)} stroke="rgba(255,255,255,0.07)" />
                            <text x="38" y={y(max * k) + 3} textAnchor="end" fontSize="10" fill="#8c8a80">
                                {(max * k).toFixed(1)}
                            </text>
                        </g>
                    ))}
                    {series.map((s, i) => (
                        <path key={s.name} d={path(s.points)} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
                            <title>{s.name}</title>
                        </path>
                    ))}
                    <text x="44" y="176" fontSize="10" fill="#8c8a80">
                        {when(t0)}
                    </text>
                    <text x="592" y="176" textAnchor="end" fontSize="10" fill="#8c8a80">
                        {when(t1)}
                    </text>
                </svg>
            )}
            <p className="mt-1 text-[11px] text-muted">TH/s, one point per hour.</p>
        </section>
    );
}

export default function OnlineMiners() {
    const [data, setData] = useState<Data | null>(null);
    const [difficulty, setDifficulty] = useState<number | null>(null);
    const [error, setError] = useState(false);
    const [extra, setExtra] = useState(0);

    const load = useMemo(
        () => async () => {
            try {
                const [split, diff] = await Promise.all([fetch("/api/mining/split?live=1", { cache: "no-store" }), fetch("/api/mining/proxy?t=diff", { cache: "no-store" })]);
                if (!split.ok) throw new Error(`HTTP ${split.status}`);
                setData(toData(await split.json()));
                const d = diff.ok ? Number(await diff.text()) : 0;
                if (d > 0) setDifficulty(d);
                setError(false);
            } catch {
                setError(true);
            }
        },
        []
    );
    usePoll(load);

    if (!data) return <p className={`${panel} text-sm text-muted`}>{error ? "Could not load the miners — trying again in a minute." : "Loading miners…"}</p>;

    const total = data.miners.reduce((s, m) => s + m.ths, 0);
    const D = difficulty;
    const p = (ths: number, s: number) => (D ? chance(ths, s, D) : 0);
    const yearly = p(total + extra, 31_536_000);
    const tiles = [
        { label: "Online now", value: `${data.miners.length} ${data.miners.length === 1 ? "miner" : "miners"}` },
        { label: "Hashrate", value: `${total.toFixed(2)} TH/s`, hot: true },
        { label: "Chance this year", value: oneIn(p(total, 31_536_000)) },
        { label: "One block pays", value: "3.125 BTC + fees" },
    ];

    return (
        <div className="space-y-4">
            {data.found.map((f) => (
                <a key={f.txid} href={`https://mempool.space/tx/${f.txid}`} target="_blank" rel="noreferrer" className="block rounded-2xl border border-[#f7931a] bg-[#f7931a]/10 p-5 text-center text-lg font-semibold text-foreground">
                    🏆 Block found{f.height ? ` · #${f.height}` : ""} — view it on mempool ↗
                </a>
            ))}

            <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
                {tiles.map((t) => (
                    <div key={t.label} className="rounded-2xl border border-border bg-surface px-4 py-3.5">
                        <p className="text-[11px] uppercase tracking-wider text-muted">{t.label}</p>
                        <p className={`mt-1 font-mono text-xl font-semibold ${t.hot ? "text-[#f7931a]" : "text-foreground"}`}>{t.value}</p>
                    </div>
                ))}
            </div>

            <section className={panel}>
                <h2 className="text-[15px] font-semibold text-foreground">Chance to find a block</h2>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {PERIODS.map((x) => (
                        <div key={x.label} className="rounded-xl border border-border bg-background/50 px-3 py-2.5">
                            <p className="text-xs text-muted">{x.label}</p>
                            <p className="mt-0.5 font-mono text-sm font-semibold text-foreground">{oneIn(p(total + extra, x.s))}</p>
                        </div>
                    ))}
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                    <label htmlFor="extra-ths" className="text-muted">
                        What if you add hashrate?
                    </label>
                    <input id="extra-ths" type="range" min="0" max="500" step="5" value={extra} onChange={(e) => setExtra(Number(e.target.value))} className="min-w-[160px] flex-1 accent-[#f7931a]" />
                    <span className="font-mono text-foreground" aria-live="polite">
                        +{extra} → {(total + extra).toFixed(1)} TH/s
                    </span>
                </div>
                {yearly > 0 && (
                    <p className="mt-3 text-sm text-muted">
                        A year at this hashrate is about as likely as <span className="font-semibold text-foreground">{Math.round(Math.log2(1 / yearly))} heads in a row</span> with a coin.
                        {D ? ` Network difficulty: ${short(D)}.` : ""}
                    </p>
                )}
            </section>

            <section className={panel}>
                <h2 className="text-[15px] font-semibold text-foreground">Online miners</h2>
                {data.miners.length === 0 && <p className="mt-3 text-sm text-muted">No miner is online right now.</p>}
                {data.miners.map((m, i) => {
                    const color = COLORS[i % COLORS.length];
                    // logarithmic: on a straight scale the best share would be invisible next to the difficulty
                    const reach = D && m.best > 1 ? Math.min(100, (Math.log10(m.best) / Math.log10(D)) * 100) : 0;
                    return (
                        <div key={m.id} className="mt-3 border-t border-border pt-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                <span className="flex items-center gap-2">
                                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                                    <b className="text-foreground">{m.name}</b>
                                    <span className="rounded-full border border-border px-2 text-[11px] text-muted">{POOLS[m.pool] ?? m.pool}</span>
                                </span>
                                <span className="text-muted">
                                    <span className="font-mono text-foreground">{m.ths.toFixed(2)} TH/s</span> · today {oneIn(p(m.ths, 86_400))} · this year {oneIn(p(m.ths, 31_536_000))}
                                </span>
                            </div>
                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                                <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${reach}%`, background: color }} />
                            </div>
                            <p className="mt-1.5 text-xs text-muted">
                                {m.best && D ? (
                                    <>
                                        Best ever <b className="font-mono text-[#f7931a]">{short(m.best)}</b> — a block needs {Math.round(D / m.best).toLocaleString("en-US")}× more (log scale).
                                    </>
                                ) : (
                                    "Best ever: not reported by the pool yet."
                                )}
                            </p>
                        </div>
                    );
                })}
            </section>

            {data.miners.length > 0 && <History miners={data.miners} />}
        </div>
    );
}
