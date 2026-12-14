"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Card, Button } from "@/components/ui/core";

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
}
interface AddressView {
    address: string;
    workers: Worker[];
    rows: { person: string; work: number; sharePct: number; ths: number }[];
    total: number;
    ths: number;
}
type PersonRow = AddressView["rows"][number];
interface Payload {
    canEdit: boolean;
    live: boolean;
    asOf: string;
    addresses: AddressView[];
}

const POOL_LABEL: Record<string, string> = { ck: "solo.ckpool", de: "desolo", fr: "frsolo", eu: "eusolo", st: "stratum.ckpool", pp: "public-pool", at: "AtlasPool" };
const short = (a: string) => (a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);
const fmtWork = (v: number) => (v >= 100 ? v.toFixed(0) : v.toFixed(2));
const fmtTh = (v: number) => (v > 0 ? v.toFixed(2) : "–");

type Draft = { key: string; rows: { person: string; percent: string }[] };

const PALETTE = ["#d6a24c", "#52c98a", "#6aa9ff", "#b58cff", "#ff7a9c", "#4fd1c5", "#f0a35e"];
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
@media (prefers-reduced-motion:reduce){.ms-rise,.ms-pop,.ms-ping::after,.ms-dot-on{animation:none!important}}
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
        <div className="relative mx-auto h-60 w-60">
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
                    {miners} {miners === 1 ? "miner" : "miners"}
                </span>
            </div>
            {un && <p className="mt-2 text-[11.5px] text-primary-strong">Set the owners of these miners below</p>}
        </div>
    );
}

/** Who owns which miner, and how a block reward would be split between the owners. */
export default function MiningSplit({
    refreshMs = 30000,
    dataUrl = "/api/mining/split?live=1",
    readOnly = false,
    onLocked,
    actions,
}: {
    refreshMs?: number;
    /** Where the figures come from. A share link reads its own, read-only route. */
    dataUrl?: string;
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

    async function saveOwners() {
        if (!draft) return;
        setBusy(true);
        setMsg(null);
        try {
            const owners = draft.rows.filter((r) => r.person.trim() || r.percent.trim()).map((r) => ({ person: r.person.trim(), percent: Number(r.percent) }));
            const r = await fetch("/api/mining/owners", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: draft.key, owners }) });
            const j = (await r.json().catch(() => ({}))) as { error?: string };
            if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
            setDraft(null);
            reload();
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
                            Every hour the platform saves each worker&apos;s hashrate. A person&apos;s share is the work of each miner times that person&apos;s percentage of the miner, added up since the first sample, and divided by the work of all the
                            miners on the reward address.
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
                const online = a.workers.filter((w) => w.ths > 0).length;
                return (
                    <div key={a.address} className="ms-rise overflow-hidden rounded-2xl border border-border bg-gradient-to-b from-surface-strong to-surface" style={vars({ "--d": `${ai * 0.08}s` })}>
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-white/[0.015] px-5 py-3.5">
                            <span className="inline-flex items-center gap-2 font-mono text-[13px] text-muted">
                                <span className="h-2 w-2 rounded-[3px] bg-primary" style={{ boxShadow: "0 0 12px #d6a24c" }} />
                                <b className="font-medium text-foreground">{short(a.address)}</b>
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

                        <div className="grid gap-6 px-5 py-5 lg:grid-cols-[260px_1fr]">
                            <Donut rows={people} color={col} ths={a.ths} ready={ready} />
                            <div>
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                                    <h3 className="text-[15px] font-semibold text-foreground">Who contributes</h3>
                                    <span className="text-xs text-muted">Share of all the work produced so far</span>
                                </div>
                                {people.length === 0 ? (
                                    <p className="text-xs text-muted">Waiting for the first samples.</p>
                                ) : (
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
                                        {people.map((r, i) => (
                                            <PersonCard key={r.person} r={r} color={col(r.person)} moved={moved(a.address, r.person)} moveKey={data.asOf} miners={a.workers.filter((w) => (r.person === "Unassigned" ? w.owners.length === 0 : w.owners.some((o) => o.person === r.person))).length} vals={hist[`${a.address}|${r.person}`] ?? []} ready={ready} delay={i * 0.07} />
                                        ))}
                                    </div>
                                )}
                                <p className="mt-3 text-xs text-muted">Work counts from the first sample and is never reset.</p>
                            </div>
                        </div>

                        <div className="px-5 pb-5">
                            <h3 className="mb-3 mt-1.5 text-[15px] font-semibold text-foreground">Miners</h3>
                            <div className="grid gap-2.5">
                                {a.workers.map((w, wi) => (
                                    <div key={w.key} className="ms-rise rounded-[14px] border border-border bg-surface-strong px-3.5 py-3 transition hover:border-border-strong" style={vars({ "--d": `${wi * 0.06}s` })}>
                                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
                                            <span className={`h-[9px] w-[9px] shrink-0 rounded-full ${w.ths > 0 ? "bg-accent ms-dot-on" : "bg-faint"}`} />
                                            <div className="flex min-w-[9.5rem] items-center gap-2.5">
                                                <b className="text-sm font-semibold text-foreground">{w.name}</b>
                                                <span className="rounded-full border border-border px-2 text-[11px] text-muted">{POOL_LABEL[w.pool] ?? w.pool}</span>
                                            </div>
                                            <div className="min-w-[11rem] flex-1">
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
                                            <div className="text-xs text-muted">
                                                Work{" "}
                                                <b className="font-mono font-medium text-foreground">
                                                    <Num value={w.work} fmt={fmtWork} />
                                                </b>{" "}
                                                TH/s·h
                                            </div>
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
                                                <Button variant="ghost" size="sm" onClick={() => setDraft({ key: w.key, rows: w.owners.length ? w.owners.map((o) => ({ person: o.person, percent: String(o.percent) })) : [{ person: "", percent: "100" }] })}>
                                                    Edit
                                                </Button>
                                            )}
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
                                                <div className="flex flex-wrap gap-2 pt-1">
                                                    <Button variant="ghost" size="sm" onClick={() => setDraft({ ...draft, rows: [...draft.rows, { person: "", percent: "" }] })}>
                                                        + Owner
                                                    </Button>
                                                    <Button size="sm" disabled={busy} onClick={saveOwners}>
                                                        Save
                                                    </Button>
                                                    <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
                                                        Cancel
                                                    </Button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                );
            })}
        </section>
    );
}
