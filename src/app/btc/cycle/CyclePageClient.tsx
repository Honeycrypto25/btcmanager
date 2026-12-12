"use client";

import React, { useMemo, useState } from "react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { buildModel, fmtUsd, type Cycle, type CurrentCycle } from "@/lib/btc-cycles";
import AthZonesTab from "./AthZonesTab";
import CyclesTab from "./CyclesTab";
import MyBtcTab from "./MyBtcTab";
import PredictionsTab from "./PredictionsTab";
import { Card } from "./ui";

/**
 * Tabs of the BTC cycle page. To add a strategy: create a tab component and register it here
 * (see the maintenance note in src/lib/btc-cycles.ts).
 */
const TABS = [
    { id: "zones", label: "ATH accumulation zones" },
    { id: "cycles", label: "Previous cycles" },
    { id: "pred", label: "Predictions" },
    { id: "btc", label: "My BTC value" },
    { id: "new", label: "+ New strategy" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export type CyclePageProps = {
    finished: Cycle[];
    current: CurrentCycle;
    autoClosed: Cycle[];
    btcAmount: number;
    asOf: string;
    notes: string[];
};

export default function CyclePageClient({ finished, current, autoClosed, btcAmount, asOf, notes }: CyclePageProps) {
    const [tab, setTab] = useState<TabId>("zones");
    const model = useMemo(() => buildModel(finished, current, asOf), [finished, current, asOf]);

    return (
        <DashboardLayout>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-faint">
                <span>
                    Prices as of {asOf} · ATH {fmtUsd(current.athPrice)} · price {fmtUsd(current.price)} · lowest since ATH {fmtUsd(current.lowPrice)} ({current.lowDate})
                </span>
            </div>

            {(notes.length > 0 || autoClosed.length > 0) && (
                <div className="mb-4 rounded-lg border border-yellow-600/40 bg-yellow-500/10 px-4 py-2 text-xs text-yellow-300">
                    {notes.map((n) => (
                        <p key={n}>{n}</p>
                    ))}
                </div>
            )}

            <div className="mb-4 flex flex-wrap gap-1 border-b border-border">
                {TABS.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        onClick={() => setTab(t.id)}
                        className={`-mb-px border-b-2 px-4 py-2 text-sm transition-colors ${
                            tab === t.id
                                ? "border-primary font-medium text-primary"
                                : t.id === "new"
                                  ? "border-transparent text-faint hover:text-foreground"
                                  : "border-transparent text-muted hover:text-foreground"
                        }`}
                    >
                        {t.label}
                    </button>
                ))}
            </div>

            {tab === "zones" && <AthZonesTab initialAth={current.athPrice} initialPrice={current.price} />}
            {tab === "cycles" && <CyclesTab model={model} />}
            {tab === "pred" && <PredictionsTab model={model} />}
            {tab === "btc" && <MyBtcTab model={model} btcAmount={btcAmount} />}
            {tab === "new" && (
                <Card>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-faint">Future strategies</div>
                    <p className="mt-2 text-sm text-muted">
                        Each new strategy gets its own tab, with its own rules and predictions. Every time a cycle ends, its predictability score is updated, and the comparison
                        table in the “Predictions” tab shows which strategy has been the most accurate over time.
                    </p>
                </Card>
            )}
        </DashboardLayout>
    );
}
