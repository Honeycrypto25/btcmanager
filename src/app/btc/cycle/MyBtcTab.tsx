"use client";

import React, { useMemo, useState } from "react";
import { fmtUsd, pct, type CycleModel } from "@/lib/btc-cycles";
import { Card, H2, Legend, Note, Stat, cDown, cUp } from "./ui";

type Target = { key: string; label: string; price: number | null };

/** What the user's BTC would be worth at each prediction (bottoms and next ATH), or at a price they type. */
export default function MyBtcTab({ model, btcAmount }: { model: CycleModel; btcAmount: number }) {
    const { cur, methods, projection, riseFromLow } = model;
    const targets = useMemo<Target[]>(
        () => [
            { key: "avg", label: `${model.rows.length}-cycle average projection (ATH)`, price: projection.nextAth },
            { key: "trend", label: "Trend estimate (ATH)", price: riseFromLow.trend },
            { key: "last", label: "Same as last cycle (ATH)", price: riseFromLow.last },
            { key: "ath", label: "Current ATH (reference)", price: cur.athPrice },
            ...methods.map((m) => ({ key: "b_" + m.name, label: "Predicted bottom: " + m.name, price: m.price })),
            { key: "custom", label: "Custom price", price: null },
        ],
        [model, projection.nextAth, riseFromLow.trend, riseFromLow.last, cur.athPrice, methods]
    );

    const [amountStr, setAmountStr] = useState(btcAmount ? String(btcAmount) : "");
    const [key, setKey] = useState("avg");
    const [px, setPx] = useState(String(Math.round(projection.nextAth)));

    const amt = Math.max(0, parseFloat(amountStr) || 0);
    const tgt = Math.max(0, parseFloat(px) || 0);
    const now = amt * cur.price;
    const low = amt * cur.lowPrice;
    const vs = (price: number) => {
        if (now <= 0) return <span className="text-muted">—</span>;
        const v = amt * price - now;
        return (
            <span className={v >= 0 ? cUp : cDown}>
                {v >= 0 ? "+" : "-"}
                {fmtUsd(Math.abs(v))} ({pct((v / now) * 100, 0)})
            </span>
        );
    };
    const botVals = methods.map((m) => amt * m.price);

    const aths: { label: string; price: number; muted?: boolean }[] = [
        ...(tgt > 0 ? [{ label: "Your target price", price: tgt }] : []),
        { label: "Trend (shrinking multiples)", price: riseFromLow.trend },
        { label: `Same as last cycle (${riseFromLow.lastMult.toFixed(1)}×)`, price: riseFromLow.last },
        { label: "Current ATH (reference)", price: cur.athPrice },
        { label: `${model.rows.length}-cycle average (not usable)`, price: projection.nextAth, muted: true },
    ];

    const inputCls = "rounded-lg border border-border bg-background px-3 py-2 font-num text-foreground outline-none focus:border-primary/50";

    return (
        <div>
            <Card>
                <div className="text-[11px] font-medium uppercase tracking-wider text-faint">Your BTC</div>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                    <input type="number" min="0" step="0.00000001" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} className={`${inputCls} w-48 text-lg`} />
                    <span className="text-muted">BTC</span>
                </div>
                <Note>Your total across the wallets in the app, as of the last sync. You can edit it to test other amounts.</Note>
            </Card>

            <Card className="mt-3">
                <div className="text-[11px] font-medium uppercase tracking-wider text-faint">What if BTC reaches…</div>
                <select
                    value={key}
                    onChange={(e) => {
                        const t = targets.find((x) => x.key === e.target.value);
                        setKey(e.target.value);
                        if (t?.price != null) setPx(String(Math.round(t.price)));
                    }}
                    className={`${inputCls} mt-2 max-w-full text-sm`}
                >
                    {targets.map((t) => (
                        <option key={t.key} value={t.key}>
                            {t.label}
                        </option>
                    ))}
                </select>
                <div className="mt-2 flex items-center gap-2">
                    <span className="text-muted">$</span>
                    <input
                        type="number"
                        min="0"
                        step="1000"
                        placeholder="Type a price"
                        value={px}
                        onChange={(e) => {
                            setPx(e.target.value);
                            setKey("custom");
                        }}
                        className={`${inputCls} w-52 text-lg`}
                    />
                </div>
                <Note>The price is filled automatically from the prediction you pick above. You can also type your own price. It is added to the cards and to the ATH table below.</Note>
            </Card>

            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <Stat title="Value today" value={fmtUsd(now)} sub={`${amt} BTC × ${fmtUsd(cur.price)}`} />
                <Stat title="At the lowest so far" value={fmtUsd(low)} valueClass={cDown} sub={`${amt} BTC × ${fmtUsd(cur.lowPrice)}`} />
                <Stat
                    title="At the predicted bottoms"
                    value={`${fmtUsd(Math.min(...botVals))} … ${fmtUsd(Math.max(...botVals))}`}
                    valueClass={cDown}
                    sub={`range across the ${methods.length} methods`}
                />
                {tgt > 0 ? (
                    <Stat title={`At ${fmtUsd(tgt)}`} value={fmtUsd(amt * tgt)} valueClass={cUp} sub={now > 0 ? `${pct((amt * tgt / now - 1) * 100, 0)} vs. today` : "—"} />
                ) : (
                    <Stat title="At your target price" value="—" valueClass="text-muted" sub="enter a price or pick a prediction above" />
                )}
            </div>

            <H2>If the bottom is as predicted</H2>
            <Card className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Scenario</th>
                            <th className="px-3 py-2 text-right font-medium">BTC price</th>
                            <th className="px-3 py-2 text-right font-medium">Your value</th>
                            <th className="px-3 py-2 text-right font-medium">Vs. today</th>
                        </tr>
                    </thead>
                    <tbody>
                        {methods.map((m) => (
                            <tr key={m.name} className="border-b border-border">
                                <td className="px-3 py-3 text-left text-foreground">{m.name}</td>
                                <td className="px-3 py-3 text-right font-num">{fmtUsd(m.price)}</td>
                                <td className="px-3 py-3 text-right font-num font-medium">{fmtUsd(amt * m.price)}</td>
                                <td className="px-3 py-3 text-right font-num">{vs(m.price)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>

            <H2>If the next ATH is as estimated</H2>
            <Card className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Scenario</th>
                            <th className="px-3 py-2 text-right font-medium">BTC price</th>
                            <th className="px-3 py-2 text-right font-medium">Your value</th>
                            <th className="px-3 py-2 text-right font-medium">Vs. today</th>
                        </tr>
                    </thead>
                    <tbody>
                        {aths.map((a) => (
                            <tr key={a.label} className={`border-b border-border ${a.muted ? "opacity-50" : ""}`}>
                                <td className="px-3 py-3 text-left text-foreground">{a.label}</td>
                                <td className="px-3 py-3 text-right font-num">{fmtUsd(a.price)}</td>
                                <td className="px-3 py-3 text-right font-num font-medium">{fmtUsd(amt * a.price)}</td>
                                <td className="px-3 py-3 text-right font-num">{vs(a.price)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>
            <Note>Not investment advice. Predictions come from only {model.rows.length} past cycles. Values are your BTC × the scenario price, before fees and taxes.</Note>

            <Legend
                items={[
                    ["Your BTC", "The amount of BTC you hold: the total of your wallets at the last sync. Editable here."],
                    ["Value today", "Your BTC × the current price."],
                    ["Scenario price", "The BTC price in that scenario: a predicted bottom, or an estimated next ATH (from the Predictions tab)."],
                    ["Your value", "Your BTC × the scenario price."],
                    ["Vs. today", "How much your holding would gain or lose compared with its value today, in $ and %."],
                    ["What if BTC reaches…", "A price filled automatically from the prediction you choose in the list (default: the average projection), or a custom price you type. Shown in a card and as the first row of the ATH table."],
                    ["Reference rows", "The current ATH is shown only as a reference point, not as a prediction."],
                    ["Average (not usable)", "The average-rise estimate is shown faded because it is pulled up by the first cycles and is not realistic."],
                ]}
            />
        </div>
    );
}
