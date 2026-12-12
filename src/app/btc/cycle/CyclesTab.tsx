"use client";

import React from "react";
import { durLong, fmtUsd, pct, priceTip, type CycleModel } from "@/lib/btc-cycles";
import EvolutionChart from "./EvolutionChart";
import GrowthTable from "./GrowthTable";
import { Card, H2, Legend, Note, Stat, Tipped, cDown, cUp, useTip } from "./ui";

function Bars({ rows, color }: { rows: { label: string; width: number; text: string }[]; color: string }) {
    return (
        <Card>
            <div className="space-y-2">
                {rows.map((r) => (
                    <div key={r.label} className="flex items-center gap-3 text-xs">
                        <div className="w-24 shrink-0 text-muted">{r.label}</div>
                        <div className="h-2.5 flex-1 rounded-full bg-background">
                            <div className="h-2.5 rounded-full" style={{ width: `${Math.max(1, Math.min(100, r.width))}%`, backgroundColor: color }} />
                        </div>
                        <div className="w-24 shrink-0 text-right font-num text-muted">{r.text}</div>
                    </div>
                ))}
            </div>
        </Card>
    );
}

export default function CyclesTab({ model }: { model: CycleModel }) {
    const { rows, cur, projection: p } = model;
    const last = rows[rows.length - 1];
    const earlier = rows
        .slice(-3, -1)
        .reverse()
        .map((r) => pct(r.rise, 0))
        .join(" and ");
    const { bind, el: tipEl } = useTip();
    const logv = (x: number) => Math.log10(1 + x / 100);
    const maxRise = Math.max(...rows.map((r) => r.rise));

    return (
        <div>
            <div className="grid gap-3 md:grid-cols-3">
                <Stat title="Average drop" value={pct(model.avgDrop3)} valueClass={cDown} sub="last 3 finished cycles" />
                <Stat
                    title="Last cycle rise"
                    value={pct(last.rise, 0)}
                    valueClass={cUp}
                    sub={earlier ? `vs. ${earlier} before: it keeps shrinking` : undefined}
                />
                <Stat title="Current cycle" value={pct(cur.drop)} valueClass={cDown} sub={`day ${cur.daysSoFar} after ATH · not finished`} />
            </div>

            <Card className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[820px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Cycle</th>
                            <th className="px-3 py-2 text-right font-medium">ATH</th>
                            <th className="px-3 py-2 text-right font-medium">Drop ↓</th>
                            <th className="px-3 py-2 text-right font-medium">Bottom</th>
                            <th className="px-3 py-2 text-right font-medium">Rise ↑</th>
                            <th className="px-3 py-2 text-right font-medium">Next ATH</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((r) => (
                            <tr key={r.name} className="border-b border-border">
                                <td className="px-3 py-3 text-left text-foreground">{r.name}</td>
                                <td className="px-3 py-3 text-right font-num">
                                    {fmtUsd(r.athPrice)}
                                    <div className="text-xs text-muted">{r.athDate}</div>
                                </td>
                                <td className="px-3 py-3 text-right font-num">
                                    <div className={`font-medium ${cDown}`}>{pct(r.drop)}</div>
                                    <div className="text-xs text-muted">
                                        {fmtUsd(r.athPrice)} → {fmtUsd(r.lowPrice)}
                                    </div>
                                    <div className="text-xs text-muted">
                                        {r.daysDown} days ({durLong(r.daysDown)})
                                    </div>
                                </td>
                                <td className="px-3 py-3 text-right font-num">
                                    {fmtUsd(r.lowPrice)}
                                    <div className="text-xs text-muted">{r.lowDate}</div>
                                </td>
                                <td className="px-3 py-3 text-right font-num">
                                    <div className={`font-medium ${cUp}`}>{pct(r.rise, 0)}</div>
                                    <div className="text-xs text-muted">
                                        {fmtUsd(r.lowPrice)} → {fmtUsd(r.nextAthPrice)}
                                    </div>
                                    <div className="text-xs text-muted">
                                        {r.daysUp} days ({durLong(r.daysUp)})
                                    </div>
                                </td>
                                <td className="px-3 py-3 text-right font-num">
                                    {fmtUsd(r.nextAthPrice)}
                                    <div className="text-xs text-muted">{r.nextAthDate}</div>
                                </td>
                            </tr>
                        ))}
                        <tr className="border-b border-border">
                            <td className="px-3 py-3 text-left text-foreground">Current</td>
                            <td className="px-3 py-3 text-right font-num">
                                {fmtUsd(cur.athPrice)}
                                <div className="text-xs text-muted">{cur.athDate}</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                <div className={`font-medium ${cDown}`}>{pct(cur.drop)}</div>
                                <div className="text-xs text-muted">
                                    {fmtUsd(cur.athPrice)} → {fmtUsd(cur.lowPrice)}
                                </div>
                                <div className="text-xs text-muted">
                                    {cur.daysSoFar} days ({durLong(cur.daysSoFar)}) so far
                                </div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                {fmtUsd(cur.lowPrice)}
                                <div className="text-xs text-muted">{cur.lowDate} (so far)</div>
                            </td>
                            <td className="px-3 py-3 text-right text-muted">in progress</td>
                            <td className="px-3 py-3 text-right text-muted">—</td>
                        </tr>
                        <tr className="border-b border-border bg-white/[0.04]">
                            <td className="px-3 py-3 text-left text-foreground">Average of all finished cycles</td>
                            <td className="px-3 py-3 text-right text-muted">—</td>
                            <td className="px-3 py-3 text-right font-num">
                                <div className={`font-medium ${cDown}`}>{pct(model.avgDrop)}</div>
                                <div className="text-xs text-muted">
                                    {model.avgDaysDown} days ({durLong(model.avgDaysDown)})
                                </div>
                            </td>
                            <td className="px-3 py-3 text-right text-muted">—</td>
                            <td className="px-3 py-3 text-right font-num">
                                <div className={`font-medium ${cUp}`}>{pct(model.avgRise, 0)}</div>
                                <div className="text-xs text-muted">
                                    {model.avgDaysUp} days ({durLong(model.avgDaysUp)})
                                </div>
                            </td>
                            <td className="px-3 py-3 text-right text-muted">—</td>
                        </tr>
                        <tr className="bg-white/[0.04]">
                            <td className="px-3 py-3 text-left text-foreground">
                                Current cycle projection
                                <div className="text-xs text-muted">based on that average</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                {fmtUsd(cur.athPrice)}
                                <div className="text-xs text-muted">{cur.athDate} · current ATH</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                <div className={`font-medium ${cDown}`}>{pct(p.drop)}</div>
                                <div className="text-xs text-muted">
                                    {fmtUsd(cur.athPrice)} → {fmtUsd(p.bottom)}
                                </div>
                                <div className="text-xs text-muted">{p.daysDown} days</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                <Tipped bind={bind} text={priceTip("Projected bottom", p.bottom, cur.price, cur.lowPrice)}>
                                    {fmtUsd(p.bottom)}
                                </Tipped>
                                <div className="text-xs text-muted">{p.bottomDate} · projected bottom</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                <div className={`font-medium ${cUp}`}>{pct(p.rise, 0)}</div>
                                <div className="text-xs text-muted">
                                    {fmtUsd(p.bottom)} → {fmtUsd(p.nextAth)}
                                </div>
                                <div className="text-xs text-muted">{p.daysUp} days</div>
                            </td>
                            <td className="px-3 py-3 text-right font-num">
                                <Tipped bind={bind} text={priceTip("Projected ATH", p.nextAth, cur.price, cur.lowPrice)}>
                                    {fmtUsd(p.nextAth)}
                                </Tipped>
                                <div className="text-xs text-muted">{p.nextAthDate} · projected ATH</div>
                            </td>
                        </tr>
                    </tbody>
                </table>
                <Note>
                    <b className="text-muted">Careful with the average rise:</b> it is pulled up by the first cycles, so the projected ATH is not realistic. For comparison: with the same
                    rise as the last cycle ({pct(last.rise, 0)}) from the same projected bottom you would get {fmtUsd(p.nextAthSameRiseAsLast)}. The projected bottom (
                    {fmtUsd(p.bottom)}) {p.bottom < cur.lowPrice ? "is also below the real lowest price so far (" + fmtUsd(cur.lowPrice) + ")" : "is above the lowest price so far"}
                    {cur.dayNow > p.daysDown ? ", and its projected date has already passed" : ""}: the current cycle is on day {cur.dayNow} after the ATH. Figures differ slightly between sources (exchange prices, time of day).
                </Note>
            </Card>

            <H2>Cycle evolution</H2>
            <EvolutionChart model={model} />

            <GrowthTable model={model} />

            <H2>Drop from ATH to bottom (%)</H2>
            <Bars
                color="#e5605a"
                rows={[
                    ...rows.map((r) => ({ label: r.name, width: Math.abs(r.drop), text: pct(r.drop) })),
                    { label: "Current", width: Math.abs(cur.drop), text: pct(cur.drop) + " *" },
                ]}
            />

            <H2>Rise from bottom to the next ATH (%)</H2>
            <Bars color="#52c98a" rows={rows.map((r) => ({ label: r.name, width: (logv(r.rise) / logv(maxRise)) * 100, text: pct(r.rise, 0) }))} />
            <Note>Bars use a logarithmic scale, otherwise the first cycle would cover the whole chart. * cycle not finished.</Note>

            <Legend
                items={[
                    ["Cycle", "One full cycle: from an ATH, down to the bear-market bottom, then up to the next ATH."],
                    ["ATH", "All-time high at the start of the cycle: price and date."],
                    ["Drop ↓", "How much the price fell from the ATH to the bottom, in %. Below it: the prices (ATH → bottom) and how long the fall took."],
                    ["Bottom", "The lowest price of the bear market, and its date."],
                    ["Rise ↑", "How much the price rose from the bottom to the next ATH, in %. Below it: the prices (bottom → next ATH) and how long the climb took."],
                    ["Next ATH", "The peak that ended the rise. It is also the ATH that starts the following cycle."],
                    ["Current", "The cycle in progress. The drop is measured to the lowest price so far (intraday low since the ATH), and updates by itself if a new low is made."],
                    ["Average of all finished cycles", "Simple average of the finished cycles: drop, rise and durations."],
                    ["Projection", "What the current cycle would look like if it followed that average: bottom = ATH × (1 + average drop), next ATH = that bottom × (1 + average rise). Dates = the current ATH date plus the average durations. Hover the projected prices to see how far they are from the current price."],
                    [
                        "Cycle evolution chart",
                        "One zigzag through all cycles in order. Red ↓ arrows are drops, green ↑ arrows are rises; % and duration are in the row under the chart, between the two years each arrow connects. Orange dots are ATHs, blue dots are bottoms, the purple dot is the projected bottom. Price axis is logarithmic. Dashed = current cycle, still in progress. Click a green or red box to highlight all rises or all drops; use Full screen to enlarge, and Copy image (in full screen) to copy the chart as a PNG.",
                    ],
                    [
                        "Growth from cycle to cycle",
                        "How much the price grew from one cycle to the next. First row: bottom to next bottom. Second row: ATH to next ATH. Each cell shows % growth, the two prices and the time between them. Copy image copies it as a PNG; Copy table copies it as a table (pastes into Word, Docs, Excel or Sheets) plus plain text.",
                    ],
                    ["Bar charts", "The same drop and rise figures as bars. The rise chart is logarithmic."],
                ]}
            />
            {tipEl}
        </div>
    );
}
