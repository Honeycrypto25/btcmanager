"use client";

import React, { useState } from "react";
import { Card } from "@/components/ui/core";
import { GEOD_RECEIPTS_SINCE, sumByPeriod, type GeodReceiptRow, type Grouping } from "@/lib/geod/receipts-math";

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const date = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString("ro-RO", { timeZone: "UTC", ...opts });

function periodLabel(key: string, group: Grouping): string {
    if (group === "month") return date(`${key}-01`, { month: "long", year: "numeric" });
    if (group === "day") return date(key, { weekday: "short", day: "numeric", month: "short" });
    const sunday = new Date(Date.parse(`${key}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
    return `${date(key, { day: "numeric", month: "short" })} – ${date(sunday, { day: "numeric", month: "short" })}`;
}

const GROUPS: { v: Grouping; label: string }[] = [
    { v: "day", label: "Zile" },
    { v: "week", label: "Săptămâni" },
    { v: "month", label: "Luni" },
];

/** GEOD that came into the bot wallet from outside (mined or sent by hand), per day, week or month. */
export function GeodReceiptsTable({ receipts, priceUsd, today }: { receipts: GeodReceiptRow[]; priceUsd: number | null; today: string }) {
    const [group, setGroup] = useState<Grouping>("day");
    const [from, setFrom] = useState(GEOD_RECEIPTS_SINCE);
    const [to, setTo] = useState(today);
    const rows = sumByPeriod(receipts, group, from || GEOD_RECEIPTS_SINCE, to || today);
    const total = rows.reduce((a, r) => a + r.amount, 0);
    const list = receipts.filter((r) => r.at.slice(0, 10) >= (from || GEOD_RECEIPTS_SINCE) && r.at.slice(0, 10) <= (to || today));
    const input = "rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-foreground [color-scheme:dark]";
    return (
        <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-medium text-foreground">GEOD primite din afară</h3>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex overflow-hidden rounded-lg border border-white/10" role="group" aria-label="Grupare">
                        {GROUPS.map((g) => (
                            <button key={g.v} type="button" aria-pressed={group === g.v} onClick={() => setGroup(g.v)} className={`px-3 py-1 text-xs ${group === g.v ? "bg-accent/15 text-accent" : "text-muted hover:text-foreground"}`}>
                                {g.label}
                            </button>
                        ))}
                    </div>
                    <input type="date" aria-label="De la" className={input} value={from} min={GEOD_RECEIPTS_SINCE} max={to || today} onChange={(e) => setFrom(e.target.value)} />
                    <input type="date" aria-label="Până la" className={input} value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
                </div>
            </div>
            <p className="text-sm text-muted">
                Total în interval: <span className="font-mono text-foreground">{num(total)} GEOD</span>
                {priceUsd ? <span> ≈ ${(total * priceUsd).toFixed(2)} la prețul de acum</span> : null}
            </p>
            <div className="max-h-72 overflow-auto rounded-lg border border-white/10">
                <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#111] text-muted">
                        <tr>
                            <th className="px-3 py-2 font-medium">Perioada</th>
                            <th className="px-3 py-2 text-right font-medium">Intrări</th>
                            <th className="px-3 py-2 text-right font-medium">GEOD primite</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => (
                            <tr key={r.key} className="border-t border-white/5">
                                <td className="px-3 py-1.5 text-foreground">{periodLabel(r.key, group)}</td>
                                <td className="px-3 py-1.5 text-right font-mono text-muted">{r.count}</td>
                                <td className={`px-3 py-1.5 text-right font-mono ${r.amount > 0 ? "text-accent" : "text-muted"}`}>{num(r.amount)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {list.length > 0 && (
                <details className="text-xs">
                    <summary className="cursor-pointer text-muted">Vezi fiecare intrare ({list.length})</summary>
                    <ul className="mt-2 space-y-1">
                        {list.slice(0, 100).map((r) => (
                            <li key={r.signature} className="flex flex-wrap justify-between gap-2 border-t border-white/5 pt-1">
                                <span className="text-muted">
                                    {r.at.slice(8, 10)}.{r.at.slice(5, 7)} {r.at.slice(11, 16)} UTC{r.sender ? ` · de la ${short(r.sender)}` : ""}
                                </span>
                                <a href={`https://solscan.io/tx/${r.signature}`} target="_blank" rel="noreferrer" className="font-mono text-accent">
                                    +{num(r.amount)} GEOD ↗
                                </a>
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            <p className="text-[11px] text-muted">
                Citite de pe blockchain începând cu {date(GEOD_RECEIPTS_SINCE, { day: "numeric", month: "long" })}; zilele sunt în UTC. Nu intră răscumpărările botului. Un transfer făcut de tine din alt portofel apare și el aici.
            </p>
        </Card>
    );
}
