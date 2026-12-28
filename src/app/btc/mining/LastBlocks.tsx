"use client";

import React, { useEffect, useState } from "react";
import { LineChart } from "lucide-react";
import { BLOCK_SECONDS, chance, compact, oneIn, tickets } from "@/lib/mining/odds";
import type { FoundBlock } from "@/lib/mining/split";
import type { AddrHist } from "./MiningCharts";
import OddsHistory, { type Metric } from "./OddsHistory";

interface Block {
    id: string;
    height: number;
    timestamp: number;
    difficulty: number;
    tx_count: number;
    extras?: { reward?: number; pool?: { name?: string }; coinbaseAddress?: string; coinbaseAddresses?: string[] };
}

const API = "https://mempool.space/api/v1/blocks";
const COUNT = 20;
const ago = (t: number, now: number) => {
    const m = Math.max(0, Math.round((now / 1000 - t) / 60));
    return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`;
};
const took = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);
const big = (n: number) => `${(n / 1e12).toFixed(2)}T`;

const ORANGE = "#f7931a";
const POOL_COLORS: Record<string, string> = { "Foundry USA": "#38bdf8", AntPool: "#34d399", F2Pool: "#a78bfa", ViaBTC: "#f472b6", SpiderPool: "#facc15", SECPOOL: "#fb7185" };
const poolColor = (b: Block) => POOL_COLORS[b.extras?.pool?.name ?? ""] ?? "#94a3b8";

/** Our lottery tickets for one block, at the hashrate the miners have now. `seconds` is how long the block took (null when the miners' clocks disagree). A tap on a number opens its history. */
function Odds({ ths, seconds, difficulty, hist }: { ths: number; seconds: number | null; difficulty: number; hist: AddrHist | undefined }) {
    const [metric, setMetric] = useState<Metric | null>(null);
    if (!(ths > 0)) return <p className="mt-3 text-sm text-muted">No miner is online now, so there are no tickets to count.</p>;
    const s = seconds ?? BLOCK_SECONDS;
    const tiles: { id: Metric; label: string; value: string; note: string }[] = [
        { id: "tickets", label: "Our tickets", value: compact(tickets(ths, s)), note: seconds === null ? "in an average 10 min block" : `this block took ${took(s)}` },
        { id: "block", label: "Chance at this block", value: oneIn(chance(ths, s, difficulty)), note: `average block: ${oneIn(chance(ths, BLOCK_SECONDS, difficulty))}` },
        { id: "day", label: "Chance per day", value: oneIn(chance(ths, 86_400, difficulty)), note: "about 144 blocks" },
        { id: "year", label: "Chance per year", value: oneIn(chance(ths, 31_536_000, difficulty)), note: "about 52,560 blocks" },
    ];
    return (
        <>
            <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 lg:grid-cols-4">
                {tiles.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        aria-expanded={metric === t.id}
                        onClick={() => setMetric(metric === t.id ? null : t.id)}
                        className={`rounded-xl border px-3 py-2.5 text-left transition ${metric === t.id ? "border-primary bg-primary/10" : "border-border bg-surface hover:border-border-strong"}`}
                    >
                        <span className="flex items-start justify-between gap-1 text-xs text-muted">
                            {t.label}
                            <LineChart aria-hidden className="mt-0.5 h-3 w-3 shrink-0" />
                        </span>
                        <span className="mt-0.5 block font-mono text-sm font-semibold text-foreground">{t.value}</span>
                        <span className="mt-0.5 block text-[11px] text-muted">{t.note}</span>
                    </button>
                ))}
            </div>
            {metric && <OddsHistory metric={metric} hist={hist} difficulty={difficulty} />}
            <p className="mt-2 text-xs text-muted">One ticket is one hash. Calculated at our hashrate now, {ths.toFixed(2)} TH/s. Tap a number to see its history.</p>
        </>
    );
}

/** The last 20 Bitcoin blocks, the newest one large: was any of them paid to one of the miners' reward addresses? A tap on a block opens its details and our odds. Refreshes every minute while the tab is visible. */
export default function LastBlocks({ addresses, ths, hist, found }: { addresses: string[]; ths: number; hist: AddrHist | undefined; found: FoundBlock[] }) {
    const [loaded, setBlocks] = useState<Block[] | null>(null);
    const [now, setNow] = useState(0);
    const [error, setError] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        let stopped = false;
        const load = async () => {
            try {
                const first = (await (await fetch(API, { cache: "no-store" })).json()) as Block[];
                const rest = first.length <= COUNT ? ((await (await fetch(`${API}/${first[first.length - 1].height - 1}`, { cache: "no-store" })).json()) as Block[]) : [];
                if (stopped) return;
                setBlocks([...first, ...rest].slice(0, COUNT + 1)); // one more than shown: it tells how long the oldest one took
                setNow(Date.now());
                setError(false);
            } catch {
                if (!stopped) setError(true);
            }
        };
        // Poll only while the tab is on screen; coming back reloads at once.
        let timer: ReturnType<typeof setInterval> | undefined;
        const sync = () => {
            clearInterval(timer);
            if (document.hidden) return;
            void load();
            timer = setInterval(load, 60_000);
        };
        sync();
        document.addEventListener("visibilitychange", sync);
        return () => {
            stopped = true;
            clearInterval(timer);
            document.removeEventListener("visibilitychange", sync);
        };
    }, []);

    const blocks = loaded?.slice(0, COUNT);
    const mine = (b: Block) => [b.extras?.coinbaseAddress, ...(b.extras?.coinbaseAddresses ?? [])].some((a) => !!a && addresses.includes(a));
    const wins = blocks?.filter(mine).length ?? 0;
    /** Seconds since the block before it, or null when the timestamps (set by each miner) run backwards. */
    const secondsOf = (i: number) => {
        const s = loaded?.[i + 1] ? loaded[i].timestamp - loaded[i + 1].timestamp : 0;
        return s > 0 ? s : null;
    };

    return (
        <section>
            <div className="rise rounded-2xl border border-border bg-surface p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" /> Last {COUNT} blocks
                    </h2>
                    <p className={`text-sm ${wins ? "font-semibold text-primary-strong" : "text-muted"}`}>
                        {!blocks ? "" : wins ? `🎉 ${wins} of them paid our address!` : "None of them is ours yet — every new block is a new draw."}
                    </p>
                </div>

                {!blocks ? (
                    <p className="mt-4 text-sm text-muted">{error ? "mempool.space did not answer — trying again in a minute." : "Loading blocks…"}</p>
                ) : (
                    // dense: the open details take a full row and the blocks after them fill the row above
                    <div className="stagger mt-4 grid grid-flow-row-dense grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-10">
                        {blocks.map((b, i) => {
                            const won = mine(b);
                            const active = selected === b.id;
                            const latest = i === 0;
                            const pool = b.extras?.pool?.name ?? "unknown";
                            return (
                                <React.Fragment key={b.id}>
                                    <button
                                        type="button"
                                        onClick={() => setSelected(active ? null : b.id)}
                                        aria-expanded={active}
                                        aria-controls={active ? `block-${b.id}` : undefined}
                                        title={`Block ${b.height} · ${pool}`}
                                        style={{ borderTop: `3px solid ${won ? ORANGE : poolColor(b)}`, background: active ? `${poolColor(b)}26` : undefined }}
                                        className={`min-w-0 rounded-xl border text-center transition hover:-translate-y-0.5 ${latest ? "col-span-full px-4 py-6" : "px-1 py-2.5"} ${won ? "border-primary bg-primary/20" : active ? "border-border-strong" : "border-border bg-background/50 hover:border-border-strong"}`}
                                    >
                                        {latest && <span className="mb-3 block text-xs text-muted">Latest block · {ago(b.timestamp, now)}</span>}
                                        <span className={`block leading-none ${latest ? "text-4xl" : "text-base"} ${won ? "" : "text-red-400"}`}>{won ? "🏆" : "✕"}</span>
                                        <span className={`block font-mono ${latest ? "mt-3 text-2xl font-semibold" : "mt-1.5 text-xs"}`} style={{ color: ORANGE }}>{b.height}</span>
                                        <span className={`mt-1 block break-words font-semibold leading-tight ${latest ? "text-base" : "text-[11px]"}`} style={{ color: poolColor(b) }}>{pool}</span>
                                        {latest && !active && <span className="mt-3 block text-xs text-muted">Tap a block to see our odds</span>}
                                    </button>
                                    {active && (
                                        <div id={`block-${b.id}`} className="col-span-full rounded-xl border border-border bg-background/50 px-4 py-3 text-sm">
                                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                                <span className={`font-semibold ${won ? "text-primary-strong" : "text-muted"}`}>{won ? "WE WON" : "Not ours"}</span>
                                                <span className="font-mono text-foreground">#{b.height}</span>
                                                <span className="text-muted">{ago(b.timestamp, now)}</span>
                                                <span className="text-muted">
                                                    Found by <span style={{ color: poolColor(b) }}>{pool}</span>
                                                </span>
                                                {b.extras?.reward ? (
                                                    <span className="text-muted">
                                                        Reward <span className="font-mono text-foreground">{(b.extras.reward / 1e8).toFixed(4)} BTC</span>
                                                    </span>
                                                ) : null}
                                                <span className="text-muted">
                                                    Difficulty needed <span className="font-mono text-foreground">{big(b.difficulty)}</span>
                                                </span>
                                                <span className="text-muted">{b.tx_count.toLocaleString("en-US")} transactions</span>
                                                <a className="text-primary underline sm:ml-auto" href={`https://mempool.space/block/${b.id}`} target="_blank" rel="noreferrer">
                                                    View block ↗
                                                </a>
                                            </div>
                                            <Odds ths={ths} seconds={secondsOf(i)} difficulty={b.difficulty} hist={hist} />
                                        </div>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </div>
                )}

                {found.length > 0 && (
                    <div className="mt-5 border-t border-border pt-4">
                        <h3 className="text-[13px] font-semibold text-muted">Our blocks</h3>
                        <div className="mt-3 flex flex-wrap gap-3">
                            {found.map((f) => (
                                <a
                                    key={f.txid}
                                    href={`https://mempool.space/tx/${f.txid}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rise block min-w-[180px] rounded-2xl border px-5 py-4 text-center transition hover:-translate-y-0.5"
                                    style={{ borderColor: ORANGE, background: `${ORANGE}1f` }}
                                >
                                    <span className="block text-4xl leading-none">🏆</span>
                                    <span className="mt-2 block font-mono text-base" style={{ color: ORANGE }}>
                                        {f.height ? `#${f.height}` : "Block found"}
                                    </span>
                                    {f.rewardSats ? <span className="mt-1 block text-sm font-semibold text-foreground">{(f.rewardSats / 1e8).toFixed(4)} BTC</span> : null}
                                    {f.blockTime ? <span className="mt-1 block text-xs text-muted">{new Date(f.blockTime).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span> : null}
                                    <span className="mt-2 block text-xs text-primary underline">View on mempool ↗</span>
                                </a>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
}
