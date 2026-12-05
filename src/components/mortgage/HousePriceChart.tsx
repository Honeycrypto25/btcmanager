"use client";

import React, { useEffect, useState } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from "recharts";
import { Card, cn } from "@/components/ui/core";
import { getHousePriceSeries, type HpiPoint } from "@/app/actions/mortgage";
import { HPI_REGIONS } from "@/lib/mortgage/hpi-regions";

const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 }).format(n);

/** Monthly average sold price from the official UK HPI, with the target house value drawn as a reference line. */
export function HousePriceChart({ targetPrice }: { targetPrice: number }) {
    const [region, setRegion] = useState(HPI_REGIONS[0].slug);
    const [state, setState] = useState<{ region: string; points: HpiPoint[]; error: string | null } | null>(null);

    useEffect(() => {
        let cancelled = false;
        getHousePriceSeries(region)
            .then((r) => {
                if (!cancelled) setState({ region, ...r });
            })
            .catch(() => {
                if (!cancelled) setState({ region, points: [], error: "Nu am putut încărca prețurile." });
            });
        return () => {
            cancelled = true;
        };
    }, [region]);

    const loading = !state || state.region !== region;
    const points = !loading && state ? state.points : [];
    const first = points[0];
    const last = points[points.length - 1];
    const change = first && last ? ((last.averagePrice - first.averagePrice) / first.averagePrice) * 100 : null;

    return (
        <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
                <h2 className="text-lg font-medium text-foreground">Evoluția prețurilor (preț mediu de vânzare)</h2>
                <select
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    className="bg-white/[0.04] border border-border rounded-xl p-2 text-foreground text-sm focus:outline-none focus:border-primary"
                >
                    {HPI_REGIONS.map((r) => (
                        <option key={r.slug} value={r.slug}>{r.label}</option>
                    ))}
                </select>
            </div>
            <p className="text-xs text-faint mb-3">
                UK House Price Index (HM Land Registry / ONS), ultimii 6 ani. Ultimele luni sunt provizorii și se revizuiesc.
                {targetPrice > 0 && " Linia punctată e valoarea casei țintă."}
            </p>

            {loading && <p className="text-sm text-faint">Se încarcă...</p>}
            {!loading && state?.error && <p className="text-sm text-red-400">{state.error}</p>}
            {!loading && points.length > 0 && (
                <>
                    {first && last && change !== null && (
                        <p className="text-sm text-muted mb-3">
                            {last.month}: <span className="text-foreground">{gbp(last.averagePrice)}</span> · față de {first.month}:{" "}
                            <span className={cn(change >= 0 ? "text-emerald-300" : "text-red-300")}>
                                {change >= 0 ? "+" : ""}{change.toFixed(1).replace(".", ",")}%
                            </span>
                        </p>
                    )}
                    <ResponsiveContainer width="100%" height={260}>
                        <LineChart data={points}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                            <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" minTickGap={40} />
                            <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" domain={[(min: number) => Math.floor(Math.min(min, targetPrice > 0 ? targetPrice : min) * 0.97), (max: number) => Math.ceil(Math.max(max, targetPrice > 0 ? targetPrice : max) * 1.03)]} tickFormatter={(v) => `£${Math.round(Number(v) / 1000)}k`} />
                            <Tooltip
                                contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                                formatter={(v) => gbp(Number(v))}
                            />
                            {targetPrice > 0 && <ReferenceLine y={targetPrice} stroke="#f59e0b" strokeDasharray="4 4" />}
                            <Line type="monotone" dataKey="averagePrice" name="Preț mediu" stroke="#60a5fa" strokeWidth={2} dot={false} />
                        </LineChart>
                    </ResponsiveContainer>
                </>
            )}
        </Card>
    );
}
