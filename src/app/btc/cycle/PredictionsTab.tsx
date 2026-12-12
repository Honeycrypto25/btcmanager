"use client";

import React from "react";
import { fmtUsd, pct, priceTip, type CycleModel } from "@/lib/btc-cycles";
import { Card, H2, Legend, Note, Stat, Tipped, cDown, cUp, useTip } from "./ui";

export default function PredictionsTab({ model }: { model: CycleModel }) {
    const { cur, methods, timing, riseFromLow, scores } = model;
    const { bind, el: tipEl } = useTip();
    const lo = Math.min(...methods.map((m) => m.drop));
    const hi = Math.max(...methods.map((m) => m.drop));
    const shallower = cur.drop > -lo;
    const multTrail = model.rows.map((r) => `${r.mult.toFixed(r.mult >= 100 ? 0 : 1)}×`).join(" → ");

    return (
        <div>
            <div className="grid gap-3 md:grid-cols-3">
                <Stat
                    title={`Drop interval (${methods.length} methods)`}
                    value={`-${lo.toFixed(0)}% … -${hi.toFixed(0)}%`}
                    valueClass={cDown}
                    sub={`${fmtUsd(cur.athPrice * (1 - hi / 100))} … ${fmtUsd(cur.athPrice * (1 - lo / 100))}`}
                />
                <Stat title="Lowest so far" value={pct(cur.drop)} valueClass={cDown} sub={`${fmtUsd(cur.lowPrice)} · day ${cur.daysSoFar}`} />
                <Stat
                    title="Position vs. predictions"
                    value={shallower ? "Shallower" : "Within range"}
                    valueClass="text-primary"
                    sub={`real drop (${cur.drop.toFixed(1)}%) is ${shallower ? "above the shallowest prediction (-" + lo.toFixed(0) + "%)" : "inside the predicted interval"}`}
                />
            </div>

            <H2>How far could it fall (from the ATH)</H2>
            <Card className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Method</th>
                            <th className="px-3 py-2 text-right font-medium">Predicted drop</th>
                            <th className="px-3 py-2 text-right font-medium">Predicted minimum price</th>
                            <th className="px-3 py-2 text-right font-medium">Vs. lowest so far</th>
                        </tr>
                    </thead>
                    <tbody>
                        {methods.map((m) => (
                            <tr key={m.name} className="border-b border-border">
                                <td className="px-3 py-3 text-left text-foreground">{m.name}</td>
                                <td className={`px-3 py-3 text-right font-num ${cDown}`}>-{m.drop.toFixed(1)}%</td>
                                <td className="px-3 py-3 text-right font-num">
                                    <Tipped bind={bind} text={priceTip("Predicted bottom", m.price, cur.price, cur.lowPrice)}>
                                        {fmtUsd(m.price)}
                                    </Tipped>
                                </td>
                                <td className="px-3 py-3 text-right font-num text-muted">{pct((m.price / cur.lowPrice - 1) * 100)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>

            <H2>When could the bottom be</H2>
            <div className="grid gap-3 md:grid-cols-3">
                <Stat title="Days ATH → bottom (last 3)" value={`${timing.min}–${timing.max}`} sub={`average ${timing.avg} days`} />
                <Stat
                    title="Predicted bottom date"
                    value={timing.date}
                    sub={timing.passed ? `already passed: today is day ${cur.dayNow}` : `day ${timing.avg} after the ATH`}
                />
                <Card>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-faint">Takeaway</div>
                    <div className="mt-1 text-sm text-primary">
                        {timing.passed
                            ? "The current cycle is longer than the recent ones. Either the bottom is already in, or this cycle is different."
                            : "The predicted bottom date is still ahead."}
                    </div>
                </Card>
            </div>

            <H2>How far could it rise from the bottom to the next ATH</H2>
            <div className="grid gap-3 md:grid-cols-3">
                <Stat
                    title={`Same as last cycle (${riseFromLow.lastMult.toFixed(1)}×)`}
                    value={fmtUsd(riseFromLow.last)}
                    valueClass={cUp}
                    sub="from today’s lowest price"
                />
                <Stat
                    title="Trend (shrinking cycle after cycle)"
                    value={fmtUsd(riseFromLow.trend)}
                    valueClass={cUp}
                    sub={`${riseFromLow.trendMult.toFixed(1)}× · ${riseFromLow.trend < cur.athPrice ? "below" : "above"} the current ATH`}
                />
                <Card>
                    <div className="text-[11px] font-medium uppercase tracking-wider text-faint">Caution</div>
                    <div className="mt-1 text-sm text-muted">
                        The multiples keep shrinking ({multTrail}). Only {model.rows.length} cycles, so the range is very wide.
                    </div>
                </Card>
            </div>

            <H2>Predictability score (tested on past cycles)</H2>
            <Card className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Method</th>
                            {model.rows.slice(2).map((r) => (
                                <th key={r.name} className="px-3 py-2 text-right font-medium">
                                    Error {r.name}
                                </th>
                            ))}
                            <th className="px-3 py-2 text-right font-medium">Average error</th>
                            <th className="px-3 py-2 text-right font-medium">Ranking</th>
                        </tr>
                    </thead>
                    <tbody>
                        {scores.map((s, i) => (
                            <tr key={s.name} className="border-b border-border">
                                <td className="px-3 py-3 text-left text-foreground">{s.name}</td>
                                {s.errors.map((e, j) => (
                                    <td key={j} className="px-3 py-3 text-right font-num text-muted">
                                        {e.toFixed(1)} p.p.
                                    </td>
                                ))}
                                <td className="px-3 py-3 text-right font-num font-medium text-foreground">{Number.isFinite(s.mae) ? `${s.mae.toFixed(1)} p.p.` : "—"}</td>
                                <td className="px-3 py-3 text-right">
                                    {i === 0 ? <span className="rounded-full border border-emerald-500/60 px-2 py-0.5 text-[11px] text-emerald-400">best</span> : `#${i + 1}`}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <Note>
                    For each cycle from the third on, every method predicts the drop using only the cycles before it, then we compare with what really happened. A lower average
                    error means better predictability. With so few tests the score is indicative, not a conclusion. Later, each new strategy tab is scored the same way.
                </Note>
            </Card>
            <Note>Not investment advice. Past cycles do not guarantee the future.</Note>

            <Legend
                items={[
                    ["Drop interval", "The lowest and highest drop predicted by the methods, with the matching BTC prices."],
                    ["Lowest so far", "The real drop in the current cycle up to today, and the day count since the ATH."],
                    ["Average of all cycles", "Predicted drop = average of every finished cycle."],
                    ["Average of the last 3", "Predicted drop = average of the three most recent finished cycles."],
                    ["Same as last cycle", "Predicted drop = the drop of the most recent finished cycle."],
                    ["Linear trend", "A straight line fitted through the drops of past cycles and extended one cycle forward. Drops have been getting smaller, so it predicts the shallowest bottom."],
                    ["Predicted minimum price", "ATH × (1 − predicted drop). Hover it to see the current price and how much more it has to fall."],
                    ["Vs. lowest so far", "How far the predicted price is from the lowest price reached so far. A negative number means the method expects a lower bottom than today’s."],
                    ["Days ATH → bottom", "How long recent bear markets took to reach their bottom. The predicted bottom date is the ATH date plus the average."],
                    ["Multiple (×)", "How many times the price multiplied from bottom to the next ATH (8× means +700%)."],
                    ["Same as last cycle / Trend (rise)", "Next ATH estimated with the last cycle’s multiple, or with a trend through the shrinking multiples, starting from today’s lowest price."],
                    ["Error (p.p.)", "Percentage points between the predicted drop and the real one, tested on a past cycle using only earlier cycles."],
                    ["Average error / ranking", "Mean of the errors. The lowest is the most predictable method so far."],
                ]}
            />
            {tipEl}
        </div>
    );
}
