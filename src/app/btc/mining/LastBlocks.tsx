"use client";

import React, { useEffect, useState } from "react";
import type { FoundBlock } from "@/lib/mining/split";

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
const big = (n: number) => `${(n / 1e12).toFixed(2)}T`;

const ORANGE = "#f7931a";
const POOL_COLORS: Record<string, string> = { "Foundry USA": "#38bdf8", AntPool: "#34d399", F2Pool: "#a78bfa", ViaBTC: "#f472b6", SpiderPool: "#facc15", SECPOOL: "#fb7185" };
const poolColor = (b: Block) => POOL_COLORS[b.extras?.pool?.name ?? ""] ?? "#94a3b8";

/** The last 20 Bitcoin blocks: was any of them paid to one of the miners' reward addresses? Refreshes every minute while the tab is visible. */
export default function LastBlocks({ addresses, found }: { addresses: string[]; found: FoundBlock[] }) {
    const [blocks, setBlocks] = useState<Block[] | null>(null);
    const [now, setNow] = useState(0);
    const [error, setError] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        let stopped = false;
        const load = async () => {
            try {
                const first = (await (await fetch(API, { cache: "no-store" })).json()) as Block[];
                const rest = first.length < COUNT ? ((await (await fetch(`${API}/${first[first.length - 1].height - 1}`, { cache: "no-store" })).json()) as Block[]) : [];
                if (stopped) return;
                setBlocks([...first, ...rest].slice(0, COUNT));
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

    const mine = (b: Block) => [b.extras?.coinbaseAddress, ...(b.extras?.coinbaseAddresses ?? [])].some((a) => !!a && addresses.includes(a));
    const wins = blocks?.filter(mine).length ?? 0;
    const open = blocks?.find((b) => b.id === selected) ?? blocks?.[0];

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
                    <>
                        <div className="stagger mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                            {blocks.map((b) => {
                                const won = mine(b);
                                const active = open?.id === b.id;
                                return (
                                    <button
                                        key={b.id}
                                        type="button"
                                        onClick={() => setSelected(b.id)}
                                        aria-pressed={active}
                                        title={`Block ${b.height} · ${b.extras?.pool?.name ?? "unknown"}`}
                                        style={{ borderTop: `3px solid ${won ? ORANGE : poolColor(b)}`, background: active ? `${poolColor(b)}26` : undefined }}
                                        className={`rounded-xl border px-2 py-4 text-center transition hover:-translate-y-0.5 ${won ? "border-primary bg-primary/20" : active ? "border-border-strong" : "border-border bg-background/50 hover:border-border-strong"}`}
                                    >
                                        <span className={`block text-2xl leading-none ${won ? "" : "text-red-400"}`}>{won ? "🏆" : "✕"}</span>
                                        <span className="mt-2 block font-mono text-sm" style={{ color: ORANGE }}>{b.height}</span>
                                        <span className="mt-1 block break-words text-[13px] font-semibold leading-tight" style={{ color: poolColor(b) }}>{b.extras?.pool?.name ?? "unknown"}</span>
                                    </button>
                                );
                            })}
                        </div>
                        {open && (
                            <div key={open.id} className="rise mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-background/50 px-4 py-3 text-sm">
                                <span className={`font-semibold ${mine(open) ? "text-primary-strong" : "text-muted"}`}>{mine(open) ? "WE WON" : "Not ours"}</span>
                                <span className="font-mono text-foreground">#{open.height}</span>
                                <span className="text-muted">{ago(open.timestamp, now)}</span>
                                <span className="text-muted">
                                    Found by <span style={{ color: poolColor(open) }}>{open.extras?.pool?.name ?? "unknown"}</span>
                                </span>
                                {open.extras?.reward ? (
                                    <span className="text-muted">
                                        Reward <span className="font-mono text-foreground">{(open.extras.reward / 1e8).toFixed(4)} BTC</span>
                                    </span>
                                ) : null}
                                <span className="text-muted">
                                    Difficulty needed <span className="font-mono text-foreground">{big(open.difficulty)}</span>
                                </span>
                                <span className="text-muted">{open.tx_count.toLocaleString("en-US")} transactions</span>
                                <a className="ml-auto text-primary underline" href={`https://mempool.space/block/${open.id}`} target="_blank" rel="noreferrer">
                                    View block ↗
                                </a>
                            </div>
                        )}
                    </>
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
