"use client";

import React from "react";
import { durLong, fmtUsd, pct, type CycleModel, type GrowthCell } from "@/lib/btc-cycles";
import { copyPngBlob, copyRich, growthToPng, growthToRich } from "./export";
import { Card, CopyButton, H2, Note, cUp } from "./ui";

function Cell({ c }: { c: GrowthCell }) {
    return (
        <td className="px-3 py-3 text-right align-top">
            <div className={`font-num font-medium ${cUp}`}>
                {pct(c.pct, 0)}
                {c.open ? "*" : ""}
            </div>
            <div className="font-num text-xs text-muted">
                {fmtUsd(c.from)} → {fmtUsd(c.to)}
            </div>
            <div className="text-xs text-muted">
                {durLong(c.days)}
                {c.open ? " so far" : ""}
            </div>
        </td>
    );
}

/** Growth from bottom to bottom and from ATH to ATH, one column per cycle transition. */
export default function GrowthTable({ model }: { model: CycleModel }) {
    const g = model.growth;
    const lastBottom = model.rows[model.rows.length - 1].lowPrice;
    return (
        <>
            <H2
                right={
                    <div className="flex gap-2">
                        <CopyButton label="⧉ Copy image" onCopy={async () => copyPngBlob(await growthToPng(g), "btc-cycle-growth.png")} />
                        <CopyButton
                            label="Copy table"
                            onCopy={() => {
                                const r = growthToRich(g);
                                return copyRich(r.html, r.text);
                            }}
                        />
                    </div>
                }
            >
                Growth from cycle to cycle
            </H2>
            <Card className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-border text-xs text-faint">
                            <th className="px-3 py-2 text-left font-medium">Growth from…</th>
                            {g.heads.map((h) => (
                                <th key={h} className="px-3 py-2 text-right font-medium">
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        <tr className="border-b border-border">
                            <td className="px-3 py-3 text-left align-middle text-foreground">Bottom → next bottom</td>
                            {g.bottoms.map((c, i) => (
                                <Cell key={i} c={c} />
                            ))}
                        </tr>
                        <tr className="border-b border-border">
                            <td className="px-3 py-3 text-left align-middle text-foreground">ATH → next ATH</td>
                            {g.aths.map((c, i) => (
                                <Cell key={i} c={c} />
                            ))}
                        </tr>
                    </tbody>
                </table>
                <Note>
                    Both rows shrink from cycle to cycle. * the current cycle’s bottom is not final. At the projected bottom ({fmtUsd(model.projection.bottom)}) the growth
                    versus the {model.rows[model.rows.length - 1].name} bottom would be {pct((model.projection.bottom / lastBottom - 1) * 100, 0)}.
                </Note>
            </Card>
        </>
    );
}
