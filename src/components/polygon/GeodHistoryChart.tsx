"use client";

import React from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/core";
import type { GeodSnapshot } from "@/lib/geod/snapshots";

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("ro-RO", { day: "numeric", month: "short", timeZone: "UTC" });

/** One point a day: GEOD in the wallet, GEOD the open orders will bring back, and their total. */
export function GeodHistoryChart({ history }: { history: GeodSnapshot[] }) {
    const data = history.map((h) => ({ ...h, label: dayLabel(h.day), total: h.wallet + h.inOrders }));
    return (
        <Card className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-medium text-foreground">Evoluția GEOD în timp</h3>
                <p className="text-[11px] text-muted">
                    <span className="text-accent">■ portofel</span> · <span className="text-amber-300">■ în ordine</span> · <span className="text-foreground">— total</span>
                </p>
            </div>
            {data.length === 0 ? (
                <p className="text-sm text-muted">Istoricul începe de azi: se salvează un punct pe zi.</p>
            ) : (
                <ResponsiveContainer width="100%" height={240}>
                    <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" tickLine={false} />
                        <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" tickLine={false} axisLine={false} width={48} tickFormatter={(v) => num(Number(v))} />
                        <Tooltip
                            content={({ active, payload }) => {
                                const r = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                                if (!r) return null;
                                return (
                                    <div className="rounded-lg border border-white/10 bg-[#111] px-3 py-2 text-xs">
                                        <p className="mb-1 text-foreground">{r.label}</p>
                                        <p className="text-accent">Portofel: {num(r.wallet)}</p>
                                        <p className="text-amber-300">În ordine: {num(r.inOrders)}</p>
                                        <p className="text-foreground">Total: {num(r.total)} GEOD</p>
                                        {r.priceUsd ? <p className="text-muted">≈ ${(r.total * r.priceUsd).toFixed(2)}</p> : null}
                                    </div>
                                );
                            }}
                        />
                        <Area dataKey="wallet" stackId="geod" stroke="#52c98a" fill="#52c98a" fillOpacity={0.35} dot={data.length === 1} />
                        <Area dataKey="inOrders" stackId="geod" stroke="#d99a1e" fill="#d99a1e" fillOpacity={0.3} dot={data.length === 1} />
                        <Line dataKey="total" stroke="#efece3" strokeWidth={2} dot={{ r: 3 }} />
                    </ComposedChart>
                </ResponsiveContainer>
            )}
        </Card>
    );
}
