"use client";

import { useId, useState, useSyncExternalStore, type CSSProperties } from "react";

/** The three picture sections of the Mining split page: where the work goes, how the shares changed, and the weekly totals. */

export interface AddrHist {
    address: string;
    /** First hour of the arrays (ms); one value per hour from here to the current hour. */
    t0: number;
    persons: string[];
    ths: Record<string, number[]>;
    share: Record<string, number[]>;
}
export interface FlowWorker {
    name: string;
    pool: string;
    work: number;
    ths: number;
    owners: { person: string; percent: number }[];
}

const HOUR = 3600000;
const fmtW = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
const dayLabel = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const whenLabel = (t: number) => new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const weekStart = (t: number) => {
    const d = new Date(t);
    const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    return day0 - ((d.getUTCDay() + 6) % 7) * 86400000;
};

const BG = "radial-gradient(1200px 300px at 0% -20%,rgba(214,162,76,.07),transparent 60%),radial-gradient(900px 300px at 100% 120%,rgba(82,201,138,.06),transparent 60%),#181714";

function Glass({ title, caption, controls, delay = 0, children }: { title: string; caption: string; controls?: React.ReactNode; delay?: number; children: React.ReactNode }) {
    return (
        <div className="ms-rise relative mx-5 mb-5 rounded-2xl border border-border px-4 pb-3 pt-4" style={{ background: BG, animationDelay: `${delay}s` } as CSSProperties}>
            <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div>
                    <h3 className="text-[15px] font-semibold text-foreground">{title}</h3>
                    <p className="mb-2.5 mt-0.5 text-xs text-muted">{caption}</p>
                </div>
                {controls && <div className="flex flex-wrap gap-2">{controls}</div>}
            </div>
            {children}
        </div>
    );
}

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
    return (
        <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-[10px] border border-border-strong">
            {options.map((o) => (
                <button
                    key={String(o.v)}
                    aria-pressed={value === o.v}
                    className="px-[11px] py-[5px] text-xs transition"
                    style={value === o.v ? { background: "rgba(214,162,76,.16)", color: "#e8bc70" } : { color: "#8c8a80" }}
                    onClick={() => onChange(o.v)}
                >
                    {o.label}
                </button>
            ))}
        </div>
    );
}

/* ------------------------------------------------------------------ where the work goes */

/** True on phone-sized screens, so the flow can be redrawn compact instead of just shrunk. */
function useNarrow(px: number): boolean {
    return useSyncExternalStore(
        (cb) => {
            const mq = window.matchMedia(`(max-width: ${px}px)`);
            mq.addEventListener("change", cb);
            return () => mq.removeEventListener("change", cb);
        },
        () => window.matchMedia(`(max-width: ${px}px)`).matches,
        () => false,
    );
}

export function FlowCard({ workers: all, color, poolLabel }: { workers: FlowWorker[]; color: (p: string) => string; poolLabel: (p: string) => string }) {
    const [hover, setHl] = useState<{ w?: number; p?: string } | null>(null);
    const [pin, setPin] = useState<{ w?: number; p?: string } | null>(null); // click / tap keeps a miner or a person selected
    const hl = hover ?? pin;
    const toggle = (n: { w?: number; p?: string }) => {
        setHl(null);
        setPin((c) => (c && c.w === n.w && c.p === n.p ? null : n));
    };
    const [mode, setMode] = useState<"work" | "now">("now");
    const narrow = useNarrow(560);
    const uid = useId().replace(/:/g, "");
    // "Hashrate now" leaves out the miners that are off (they would read 0.00 TH/s); their past work stays in "Work so far".
    const workers = mode === "now" ? all.filter((w) => w.ths >= 0.005) : all;
    const val = (w: FlowWorker) => (mode === "work" ? w.work : w.ths);

    const links: { wi: number; person: string; v: number }[] = [];
    workers.forEach((w, wi) => {
        const sum = w.owners.reduce((a, o) => a + o.percent, 0);
        if (!w.owners.length || !(sum > 0)) links.push({ wi, person: "Unassigned", v: val(w) });
        else for (const o of w.owners) links.push({ wi, person: o.person, v: (val(w) * o.percent) / sum });
    });
    const total = links.reduce((a, l) => a + l.v, 0) || 1;
    const people = [...new Set(links.map((l) => l.person))].map((p) => ({ p, v: links.filter((l) => l.person === p).reduce((a, l) => a + l.v, 0) })).sort((a, b) => b.v - a.v);
    const left = workers.map((w, i) => ({ i, v: val(w) })).sort((a, b) => b.v - a.v);
    const PAD = 14, GAP = narrow ? 12 : 16, MINH = narrow ? 58 : 48, HB = narrow ? 280 : 300;
    const avail = HB - PAD * 2 - GAP * (Math.max(left.length, people.length) - 1);
    const sc = Math.max(0.2, avail / total);
    const lay = <T extends { v: number }>(arr: T[]) => {
        let y = PAD;
        return arr.map((n) => {
            const h = Math.max(MINH, n.v * sc);
            const o = { ...n, y, h };
            y += h + GAP;
            return o;
        });
    };
    const L = lay(left);
    const R = lay(people);
    const H = Math.max(...[L, R].map((a) => (a.length ? a[a.length - 1].y + a[a.length - 1].h + PAD : 0)), 200);
    const VW = narrow ? 330 : 900;
    const x0 = narrow ? 100 : 212, x1 = narrow ? 250 : 688, mx = (x0 + x1) / 2;
    const fs1 = narrow ? 13 : 12.5, fs2 = narrow ? 11.5 : 11;
    const maxT = Math.max(...workers.map((w) => w.ths), 0.001);
    const grow: CSSProperties = { transition: "x .2s, y .2s, width .2s, height .2s" };
    const offL = new Map<number, number>();
    const offR = new Map<string, number>();
    const ribs: React.ReactNode[] = [];
    const dots: React.ReactNode[] = [];
    for (const r of R) {
        for (const l of L) {
            for (const k of links.filter((x) => x.wi === l.i && x.person === r.p)) {
                const t = Math.max(2, k.v * sc);
                const ly = l.y + (offL.get(l.i) ?? 0) + t / 2;
                const ry = r.y + (offR.get(r.p) ?? 0) + t / 2;
                offL.set(l.i, (offL.get(l.i) ?? 0) + t);
                offR.set(r.p, (offR.get(r.p) ?? 0) + t);
                const d = `M${x0} ${ly.toFixed(1)}C${mx} ${ly.toFixed(1)},${mx} ${ry.toFixed(1)},${x1} ${ry.toFixed(1)}`;
                const c = color(r.p);
                const dur = (1.1 + 3.2 * (1 - workers[l.i].ths / maxT)).toFixed(2);
                const on = !hl || (hl.w !== undefined ? k.wi === hl.w : k.person === hl.p);
                const key = `${l.i}|${r.p}`;
                ribs.push(<path key={`r${key}`} className="ms-rib" data-testid="flow-ribbon" d={d} stroke={`url(#${uid}-${people.findIndex((x) => x.p === r.p)})`} strokeWidth={t.toFixed(1)} style={{ opacity: on ? 1 : 0.06 }} />);
                dots.push(
                    <path
                        key={`d${key}`}
                        className="ms-flowp"
                        d={d}
                        stroke={c}
                        strokeWidth={Math.min(3.4, Math.max(1.6, t * 0.16)).toFixed(1)}
                        style={{ "--dur": `${dur}s`, filter: `drop-shadow(0 0 3px ${c})`, opacity: on ? 1 : 0.06 } as CSSProperties}
                    />,
                );
            }
        }
    }

    if (!all.length) return null;
    return (
        <Glass
            title="Where the work goes"
            caption={mode === "work" ? "Each ribbon is the work a miner has done so far that ends up with a person. Thicker means more. The moving dots follow the hashrate." : "Each ribbon is the hashrate a miner produces right now that ends up with a person. Thicker means more."}
            controls={
                <Seg
                    label="Flow measure"
                    value={mode}
                    options={[
                        { v: "work", label: "Work so far" },
                        { v: "now", label: "Hashrate now" },
                    ]}
                    onChange={(m) => {
                        setHl(null); // the highlight is by position, and the list changes with the mode
                        setPin(null);
                        setMode(m);
                    }}
                />
            }
            delay={0.1}
        >
            {!workers.length && <p className="py-8 text-center text-sm text-muted">No miner is producing hashrate right now.</p>}
            {workers.length > 0 && <svg viewBox={`0 0 ${VW} ${H}`} className="block h-auto w-full overflow-visible text-foreground" role="img" aria-label="Flow of work from miners to people" onMouseLeave={() => setHl(null)}>
                <defs>
                    {people.map((n, i) => (
                        <linearGradient key={n.p} id={`${uid}-${i}`} gradientUnits="userSpaceOnUse" x1={x0} y1="0" x2={x1} y2="0">
                            <stop offset="0" stopColor="#c9c6ba" stopOpacity={0.22} />
                            <stop offset="1" stopColor={color(n.p)} stopOpacity={0.55} />
                        </linearGradient>
                    ))}
                </defs>
                {ribs}
                {dots}
                {L.map((l) => {
                    const w = workers[l.i];
                    const big = hl?.w === l.i;
                    // How this miner's own output (its 100%) is divided between people.
                    const mine = links.filter((x) => x.wi === l.i);
                    const equal = w.owners.reduce((a, o) => a + o.percent, 0);
                    const shares = w.owners.length && equal > 0 ? w.owners.map((o) => ({ p: o.person, pct: (o.percent / equal) * 100 })) : mine.map((x) => ({ p: x.person, pct: 100 }));
                    const cy = l.y + l.h / 2;
                    const tx = x0 - 26;
                    const label = (o: { p: string; pct: number }) => `${o.p} ${+o.pct.toFixed(1)}%`;
                    return (
                        <g key={`l${l.i}`} className="cursor-pointer" data-testid="flow-miner" onMouseEnter={() => setHl({ w: l.i })} onClick={() => toggle({ w: l.i })}>
                            <rect x={x0 - (big ? 18 : 12)} y={big ? l.y - 4 : l.y} width={big ? 18 : 12} height={big ? l.h + 8 : l.h} rx={big ? 6 : 4} fill={big ? "#f4f2ea" : "#c9c6ba"} opacity={big ? 1 : 0.85} style={grow} />
                            <text x={tx} y={cy - (narrow ? 13 : 9)} textAnchor="end" fontSize={big ? fs1 + 3 : fs1} fontWeight={big ? 700 : 600} fill="currentColor">{w.name}</text>
                            <text className={big ? "" : "text-muted"} x={tx} y={cy + (narrow ? 1 : 7)} textAnchor="end" fontSize={big ? fs2 + 1 : fs2} fill="currentColor">{narrow ? "" : `${poolLabel(w.pool)} · `}{w.ths.toFixed(2)} TH/s</text>
                            {narrow ? (
                                shares.map((o, i) => (
                                    <text key={o.p} x={tx} y={cy + 15 + i * 13} textAnchor="end" fontSize={fs2} fontWeight={600} fill={color(o.p)}>{label(o)}</text>
                                ))
                            ) : (
                                <text data-testid="flow-miner-split" x={tx} y={cy + 23} textAnchor="end" fontSize={big ? fs2 + 1 : fs2} fontWeight={600} fill="currentColor">
                                    {shares.map((o, i) => (
                                        <tspan key={o.p} fill={color(o.p)}>{i ? "  ·  " : ""}{label(o)}</tspan>
                                    ))}
                                </text>
                            )}
                        </g>
                    );
                })}
                {R.map((r) => {
                    const big = hl?.p === r.p;
                    return (
                        <g key={`p${r.p}`} className="cursor-pointer" data-testid="flow-person" onMouseEnter={() => setHl({ p: r.p })} onClick={() => toggle({ p: r.p })}>
                            <rect x={x1} y={big ? r.y - 4 : r.y} width={big ? 18 : 12} height={big ? r.h + 8 : r.h} rx={big ? 6 : 4} fill={color(r.p)} style={grow} />
                            <text x={x1 + 26} y={r.y + r.h / 2 - (big ? 5 : 3)} fontSize={big ? fs1 + 4 : fs1} fontWeight={big ? 700 : 600} fill="currentColor">{r.p}</text>
                            <text className={big ? "" : "text-muted"} x={x1 + 26} y={r.y + r.h / 2 + (big ? 14 : 12)} fontSize={big ? fs2 + 2 : fs2} fill="currentColor">{((r.v / total) * 100).toFixed(1)}%{narrow ? "" : ` of the ${mode === "work" ? "work" : "hashrate"}`}</text>
                        </g>
                    );
                })}
            </svg>}
        </Glass>
    );
}

/* ------------------------------------------------------------------ evolution */

export function EvolutionCard({ hist, color }: { hist: AddrHist; color: (p: string) => string }) {
    const [mode, setMode] = useState<"share" | "ths">("share");
    const [range, setRange] = useState(30);
    const [hover, setHover] = useState<number | null>(null);
    const clip = "evo" + useId().replace(/[^a-zA-Z0-9]/g, "");

    const nAll = hist.persons.length ? hist.ths[hist.persons[0]].length : 0;
    const keep = Math.min(nAll, range * 24);
    const off = nAll - keep;
    const last = (p: string) => hist.share[p][nAll - 1] ?? 0;
    const names = [...hist.persons].sort((a, b) => last(b) - last(a));
    const series = (p: string) => (mode === "share" ? hist.share[p] : hist.ths[p]).slice(off);
    const times = Array.from({ length: keep }, (_, i) => hist.t0 + (off + i) * HOUR);

    const W = 900, Hh = 270, ml = 44, mr = 10, mt = 10, mb = 26, iw = W - ml - mr, ih = Hh - mt - mb;
    let body: React.ReactNode;
    if (keep < 2) {
        body = <p className="py-8 text-center text-sm text-muted">The chart needs a few hours of samples. It fills in as they are saved.</p>;
    } else {
        let ymax = 100;
        if (mode === "ths") ymax = Math.max(0.1, ...times.map((_, i) => names.reduce((a, n) => a + series(n)[i], 0))) * 1.12;
        const X = (i: number) => ml + (i / (keep - 1)) * iw;
        const Y = (v: number) => mt + ih - (v / ymax) * ih;
        const tops: number[][] = [];
        let prev: number[] = times.map(() => 0);
        for (const n of names) {
            const sv = series(n);
            const top = prev.map((b, i) => b + sv[i]);
            tops.push(top);
            prev = top;
        }
        const areas = names.map((n, ni) => {
            const top = tops[ni];
            const base = ni ? tops[ni - 1] : times.map(() => 0);
            const up = top.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join("");
            const dn = base.map((_, i) => `L${X(keep - 1 - i).toFixed(1)} ${Y(base[keep - 1 - i]).toFixed(1)}`).join("");
            const c = color(n);
            return (
                <g key={n}>
                    <path d={`${up}${dn}Z`} fill={c} fillOpacity={0.34} />
                    <path d={up} fill="none" stroke={c} strokeWidth={2} strokeLinejoin="round" />
                </g>
            );
        });
        const ticks = 5;
        const grid = Array.from({ length: 5 }, (_, k) => {
            const v = (ymax * k) / 4;
            return (
                <g key={`g${k}`}>
                    <line x1={ml} x2={W - mr} y1={Y(v)} y2={Y(v)} stroke="rgba(255,255,255,.06)" />
                    <text x={ml - 8} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-muted">{mode === "share" ? `${Math.round(v)}%` : v.toFixed(1)}</text>
                </g>
            );
        });
        // with few points several ticks would land on the same hour: one label per distinct hour
        const tickIdx = [...new Set(Array.from({ length: ticks }, (_, k) => Math.round((k / (ticks - 1)) * (keep - 1))))];
        const labels = tickIdx.map((i, k) => {
            const d = new Date(times[i]);
            const lab = range <= 1 ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }) : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "Europe/London" });
            return <text key={`t${i}`} x={X(i)} y={Hh - 8} textAnchor={k === 0 ? "start" : k === tickIdx.length - 1 ? "end" : "middle"} fontSize="11" fill="currentColor" className="text-muted">{lab}</text>;
        });
        const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
            const box = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - box.left) / (box.width || W)) * W;
            setHover(Math.max(0, Math.min(keep - 1, Math.round(((x - ml) / iw) * (keep - 1)))));
        };
        const hi = hover != null && hover < keep ? hover : null;
        const cums = hi == null ? [] : names.map((_, k) => names.slice(0, k + 1).reduce((a, n) => a + series(n)[hi], 0));
        body = (
            <div className="relative">
                {hi != null && (
                    <div
                        data-testid="evo-tip"
                        className="pointer-events-none absolute top-2 z-10 min-w-[150px] rounded-xl border border-border-strong bg-[rgba(10,10,9,.92)] px-[11px] py-[9px] text-xs shadow-xl backdrop-blur"
                        style={{ left: `${(X(hi) / W) * 100}%`, transform: X(hi) / W > 0.6 ? "translateX(calc(-100% - 14px))" : "translateX(14px)" }}
                    >
                        <div className="mb-1 text-[11px] text-muted">{whenLabel(times[hi])}</div>
                        {names.map((n) => (
                            <div key={n} className="flex items-center justify-between gap-2 py-px">
                                <span className="inline-flex items-center gap-1.5">
                                    <i className="inline-block h-2 w-2 rounded-sm" style={{ background: color(n) }} />
                                    {n}
                                </span>
                                <b className="font-mono">{mode === "share" ? `${series(n)[hi].toFixed(2)}%` : `${series(n)[hi].toFixed(2)} TH/s`}</b>
                            </div>
                        ))}
                    </div>
                )}
                <svg viewBox={`0 0 ${W} ${Hh}`} className="block h-auto w-full touch-none text-foreground" role="img" aria-label="Evolution of the work" onPointerMove={onMove} onPointerLeave={() => setHover(null)} data-testid="evo-svg">
                    <defs>
                        <clipPath id={clip}>
                            <rect x={ml} y={0} width={0} height={Hh}>
                                <animate attributeName="width" from="0" to={iw} dur="1.1s" fill="freeze" calcMode="spline" keySplines=".2 .8 .2 1" keyTimes="0;1" />
                            </rect>
                        </clipPath>
                    </defs>
                    {grid}
                    {labels}
                    <g clipPath={`url(#${clip})`}>{areas}</g>
                    {hi != null && (
                        <g>
                            <line x1={X(hi)} x2={X(hi)} y1={mt} y2={mt + ih} stroke="#f0eee6" strokeOpacity={0.5} strokeDasharray="3 4" />
                            {names.map((n, k) => (
                                <circle key={n} cx={X(hi)} cy={Y(cums[k])} r={4} fill={color(n)} stroke="#0a0a09" strokeWidth={2} />
                            ))}
                        </g>
                    )}
                </svg>
            </div>
        );
    }

    return (
        <Glass
            title="Evolution"
            caption={mode === "share" ? "How each person's share of the work changed over time." : "The hashrate each person produced, hour by hour."}
            delay={0.2}
            controls={
                <>
                    <Seg label="What to show" value={mode} onChange={setMode} options={[{ v: "share", label: "Share %" }, { v: "ths", label: "Hashrate" }]} />
                    <Seg label="Period" value={range} onChange={(v) => { setRange(v); setHover(null); }} options={[{ v: 1, label: "24 h" }, { v: 7, label: "7 d" }, { v: 30, label: "30 d" }]} />
                </>
            }
        >
            {body}
            <div className="mt-2 flex flex-wrap gap-3.5 text-xs text-muted">
                {names.map((n) => (
                    <span key={n} className="inline-flex items-center gap-1.5">
                        <i className="inline-block h-[9px] w-[9px] rounded-[3px]" style={{ background: color(n) }} />
                        {n}
                    </span>
                ))}
            </div>
        </Glass>
    );
}

/* ------------------------------------------------------------------ weekly totals */

export function WeeklyCard({ hist, color }: { hist: AddrHist; color: (p: string) => string }) {
    const [hover, setHover] = useState<number | null>(null);
    const nAll = hist.persons.length ? hist.ths[hist.persons[0]].length : 0;
    const names = [...hist.persons].sort((a, b) => (hist.share[b][nAll - 1] ?? 0) - (hist.share[a][nAll - 1] ?? 0));

    const map = new Map<number, { t: number; v: Record<string, number> }>();
    for (let i = 0; i < nAll; i++) {
        const k = weekStart(hist.t0 + i * HOUR);
        let o = map.get(k);
        if (!o) {
            o = { t: k, v: Object.fromEntries(names.map((n) => [n, 0])) };
            map.set(k, o);
        }
        for (const n of names) o.v[n] += hist.ths[n][i];
    }
    const weeks = [...map.values()].sort((a, b) => a.t - b.t).slice(-8).map((w) => ({ ...w, tot: names.reduce((a, n) => a + w.v[n], 0) }));
    const cur = weekStart(hist.t0 + (nAll - 1) * HOUR);

    const Wd = 900, Hd = 250, ml = 48, mr = 10, mt = 12, mb = 30, iw = Wd - ml - mr, ih = Hd - mt - mb;
    const ymax = Math.max(0.1, ...weeks.map((w) => w.tot)) * 1.1;
    const Y = (v: number) => mt + ih - (v / ymax) * ih;
    const slot = iw / Math.max(1, weeks.length);
    const bw = Math.min(64, slot * 0.62);
    const all = names.map((n) => weeks.reduce((a, w) => a + w.v[n], 0));
    const allT = all.reduce((a, b) => a + b, 0);

    const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
        const box = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - box.left) / (box.width || Wd)) * Wd;
        const i = Math.floor((x - ml) / slot);
        setHover(i < 0 || i >= weeks.length ? null : i);
    };
    const hw = hover != null ? weeks[hover] : null;
    const hx = hover != null ? ml + slot * (hover + 0.5) : 0;

    if (!weeks.length) return null;
    return (
        <Glass title="Weekly totals" caption="The work each partner produced in each week (Monday to Sunday), in TH/s·h." delay={0.3}>
            <div className="relative">
                {hw && (
                    <div
                        data-testid="week-tip"
                        className="pointer-events-none absolute top-1.5 z-10 min-w-[150px] rounded-xl border border-border-strong bg-[rgba(10,10,9,.92)] px-[11px] py-[9px] text-xs shadow-xl backdrop-blur"
                        style={{ left: `${(hx / Wd) * 100}%`, transform: hx / Wd > 0.6 ? "translateX(calc(-100% - 12px))" : "translateX(12px)" }}
                    >
                        <div className="mb-1 text-[11px] text-muted">Week of {dayLabel(hw.t)}</div>
                        {names.map((n) => (
                            <div key={n} className="flex items-center justify-between gap-2 py-px">
                                <span className="inline-flex items-center gap-1.5">
                                    <i className="inline-block h-2 w-2 rounded-sm" style={{ background: color(n) }} />
                                    {n}
                                </span>
                                <b className="font-mono">
                                    {fmtW(hw.v[n])} <span className="font-normal text-muted">{hw.tot ? ((hw.v[n] / hw.tot) * 100).toFixed(0) : 0}%</span>
                                </b>
                            </div>
                        ))}
                        <div className="mt-1 flex justify-between border-t border-border pt-1">
                            <span className="text-muted">Total</span>
                            <b className="font-mono">{fmtW(hw.tot)}</b>
                        </div>
                    </div>
                )}
                <svg viewBox={`0 0 ${Wd} ${Hd}`} className="block h-auto w-full text-foreground" role="img" aria-label="Weekly totals per partner" onPointerMove={onMove} onPointerLeave={() => setHover(null)} data-testid="week-svg">
                    {Array.from({ length: 5 }, (_, k) => {
                        const v = (ymax * k) / 4;
                        return (
                            <g key={k}>
                                <line x1={ml} x2={Wd - mr} y1={Y(v)} y2={Y(v)} stroke="rgba(255,255,255,.06)" />
                                <text x={ml - 8} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" className="text-muted">{Math.round(v)}</text>
                            </g>
                        );
                    })}
                    {weeks.map((w, i) => {
                        const x = ml + slot * i + (slot - bw) / 2;
                        let acc = 0;
                        const isCur = w.t === cur;
                        return (
                            <g key={w.t}>
                                <g className="ms-bar" data-testid="week-bar" style={{ "--bd": `${i * 0.06}s`, opacity: hover == null || hover === i ? 1 : 0.35, transition: "opacity .2s" } as CSSProperties}>
                                    {names.map((n) => {
                                        const v = w.v[n];
                                        const y1 = Y(acc + v);
                                        const y0 = Y(acc);
                                        acc += v;
                                        return <rect key={n} x={x.toFixed(1)} y={y1.toFixed(1)} width={bw.toFixed(1)} height={Math.max(0, y0 - y1 - 1).toFixed(1)} rx={3} fill={color(n)} fillOpacity={isCur ? 0.55 : 0.9} />;
                                    })}
                                    {isCur && <rect x={(x - 3).toFixed(1)} y={(Y(w.tot) - 3).toFixed(1)} width={(bw + 6).toFixed(1)} height={(ih - (Y(w.tot) - mt) + 3).toFixed(1)} rx={5} fill="none" stroke="#e8bc70" strokeDasharray="4 4" strokeOpacity={0.7} style={{ animation: "none" }} />}
                                </g>
                                <text x={(x + bw / 2).toFixed(1)} y={Hd - 10} textAnchor="middle" fontSize="11" fill="currentColor" className="text-muted">{dayLabel(w.t)}</text>
                                <text x={(x + bw / 2).toFixed(1)} y={(Y(w.tot) - 6).toFixed(1)} textAnchor="middle" fontSize="11" fontWeight={600} fill="currentColor">{fmtW(w.tot)}</text>
                            </g>
                        );
                    })}
                </svg>
            </div>
            <div className="overflow-x-auto">
                <table className="mt-3 w-full border-collapse text-[13px]" data-testid="week-table">
                    <thead>
                        <tr className="text-xs text-muted">
                            <th className="whitespace-nowrap px-2.5 py-1.5 text-left font-medium">Week</th>
                            {names.map((n) => (
                                <th key={n} className="whitespace-nowrap px-2.5 py-1.5 text-right font-medium">
                                    <i className="mr-1.5 inline-block h-[9px] w-[9px] rounded-[3px]" style={{ background: color(n) }} />
                                    {n}
                                </th>
                            ))}
                            <th className="whitespace-nowrap px-2.5 py-1.5 text-right font-medium">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[...weeks].reverse().map((w) => (
                            <tr key={w.t} style={w.t === cur ? { background: "rgba(214,162,76,.07)" } : undefined}>
                                <td className="whitespace-nowrap border-t border-border px-2.5 py-2 text-left" style={w.t === cur ? { boxShadow: "inset 3px 0 0 #d6a24c" } : undefined}>
                                    {dayLabel(w.t)} – {dayLabel(w.t + 6 * 86400000)}
                                    {w.t === cur && <span className="ml-2 rounded-full border px-[7px] text-[10.5px]" style={{ color: "#e8bc70", borderColor: "rgba(232,188,112,.4)" }}>so far</span>}
                                </td>
                                {names.map((n) => (
                                    <td key={n} className="whitespace-nowrap border-t border-border px-2.5 py-2 text-right">
                                        <b className="font-mono font-semibold">{fmtW(w.v[n])}</b>
                                        <small className="ml-1.5 text-[11px] text-muted">{w.tot ? ((w.v[n] / w.tot) * 100).toFixed(0) : 0}%</small>
                                    </td>
                                ))}
                                <td className="whitespace-nowrap border-t border-border px-2.5 py-2 text-right">
                                    <b className="font-mono font-semibold">{fmtW(w.tot)}</b>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot>
                        <tr className="text-muted">
                            <td className="whitespace-nowrap border-t border-border-strong px-2.5 py-2 text-left">Last {weeks.length} weeks</td>
                            {all.map((v, i) => (
                                <td key={names[i]} className="whitespace-nowrap border-t border-border-strong px-2.5 py-2 text-right">
                                    <span className="font-mono">{fmtW(v)}</span>
                                    <small className="ml-1.5 text-[11px]">{allT ? ((v / allT) * 100).toFixed(0) : 0}%</small>
                                </td>
                            ))}
                            <td className="whitespace-nowrap border-t border-border-strong px-2.5 py-2 text-right">
                                <span className="font-mono">{fmtW(allT)}</span>
                            </td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </Glass>
    );
}
