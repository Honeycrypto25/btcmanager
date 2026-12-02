"use client";

import React, { useMemo } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { Card } from "@/components/ui/core";
import type { MortgageRecordRow } from "@/app/actions/mortgage";

const COLORS = ["#60a5fa", "#f472b6", "#34d399", "#fbbf24"];
const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 }).format(n);

const income = (r: MortgageRecordRow): number | null =>
    r.selfEmploymentProfit === null && r.employmentIncome === null ? null : (r.selfEmploymentProfit ?? 0) + (r.employmentIncome ?? 0);

/**
 * Yearly income per person from the filed documents (solid line) and from the estimates for tax years not
 * filed yet (dashed). Same rule as the calculator: if a year has both, the filed figure wins.
 */
export function IncomeChart({ records }: { records: MortgageRecordRow[] }) {
    const { rows, persons, hasEstimates } = useMemo(() => {
        const usable = records.filter((r) => r.taxYear !== "necunoscut");
        const persons = [...new Set(usable.map((r) => r.person))].sort();
        const years = [...new Set(usable.map((r) => r.taxYear))].sort();

        const filed = new Map<string, number>(); // "person|year"
        const est = new Map<string, number>();
        for (const r of usable) {
            const v = income(r);
            if (v === null) continue;
            const key = `${r.person}|${r.taxYear}`;
            const target = r.docType === "ESTIMATE" ? est : filed;
            if (!target.has(key)) target.set(key, v);
        }

        const rows = years.map((y) => {
            const row: Record<string, number | string | null> = { year: y };
            for (const p of persons) {
                const f = filed.get(`${p}|${y}`);
                row[p] = f ?? null;
                row[`${p} (previziune)`] = f === undefined ? (est.get(`${p}|${y}`) ?? null) : null;
            }
            return row;
        });
        // Connect each dashed line to that person's last filed year, so the projection continues from it.
        for (const p of persons) {
            const lastFiledIdx = rows.map((r) => r[p] !== null).lastIndexOf(true);
            const hasEstAfter = rows.some((r, i) => i > lastFiledIdx && r[`${p} (previziune)`] !== null);
            if (lastFiledIdx >= 0 && hasEstAfter) rows[lastFiledIdx][`${p} (previziune)`] = rows[lastFiledIdx][p];
        }
        return { rows, persons, hasEstimates: est.size > 0 };
    }, [records]);

    if (rows.length === 0) return null;

    return (
        <Card className="p-5 sm:p-6">
            <h2 className="text-lg font-medium text-foreground mb-1">Venituri anuale</h2>
            <p className="text-xs text-faint mb-3">
                Profit self-employment + salariu PAYE, pe an fiscal. Linia continuă = declarații/documente; linia punctată = previziuni nedepuse
                {hasEstimates ? "." : " (apar după ce adaugi o previziune)."}
            </p>
            <ResponsiveContainer width="100%" height={280}>
                <LineChart data={rows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="year" tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" />
                    <YAxis tick={{ fontSize: 11 }} stroke="rgba(255,255,255,0.3)" tickFormatter={(v) => `£${Math.round(Number(v) / 1000)}k`} />
                    <Tooltip
                        contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                        formatter={(v) => gbp(Number(v))}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {persons.map((p, i) => (
                        <Line key={p} type="monotone" dataKey={p} name={p} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                    ))}
                    {persons.map((p, i) => (
                        <Line
                            key={`${p}-est`}
                            type="monotone"
                            dataKey={`${p} (previziune)`}
                            name={`${p} (previziune)`}
                            stroke={COLORS[i % COLORS.length]}
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={{ r: 3 }}
                            connectNulls
                        />
                    ))}
                </LineChart>
            </ResponsiveContainer>
        </Card>
    );
}
