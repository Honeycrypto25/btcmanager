"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { daysBetween, durShort, fmtUsd, pct, priceTip, type CycleModel, type EvoPoint } from "@/lib/btc-cycles";
import { copyPngBlob, svgToPng } from "./export";
import { COL, CopyButton, useTip } from "./ui";

type Kind = "up" | "down" | "proj";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TINT: Record<Kind, string> = { up: "#10281a", down: "#2a1215", proj: "#1d1830" };
const W = 1100;
const H_SVG = 420;
const X0 = 70;
const X1 = 1030;
const TOP = 50;
const H = 220;

type Pt = EvoPoint & { x: number; y: number };

function layout(points: EvoPoint[]): Pt[] {
    const lg = points.map((p) => Math.log10(p.price));
    const mx = Math.max(...lg);
    const mn = Math.min(...lg);
    const n = points.length;
    return points.map((p, i) => ({
        ...p,
        x: X0 + (i * (X1 - X0)) / (n - 1),
        y: TOP + ((mx - lg[i]) / (mx - mn || 1)) * H,
    }));
}

const arrowColor = (k: Kind) => (k === "proj" ? COL.proj : k === "down" ? COL.down : COL.up);

/** Zigzag through all cycles: ATH ↓ bottom ↑ ATH ..., with a projected bottom at the end. */
export default function EvolutionChart({ model }: { model: CycleModel }) {
    const [hl, setHl] = useState<Kind | null>(null);
    const [full, setFull] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const { bind, el: tipEl } = useTip();
    const pts = useMemo(() => layout(model.evo), [model.evo]);

    const enterFull = () => {
        setFull(true);
        try {
            boxRef.current?.requestFullscreen?.().catch(() => {});
        } catch {
            /* overlay only */
        }
    };
    const exitFull = () => {
        setFull(false);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };

    useEffect(() => {
        if (!full) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setFull(false);
                if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            }
        };
        const onFs = () => {
            if (!document.fullscreenElement) setFull(false);
        };
        document.addEventListener("keydown", onKey);
        document.addEventListener("fullscreenchange", onFs);
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.removeEventListener("keydown", onKey);
            document.removeEventListener("fullscreenchange", onFs);
            document.body.style.overflow = prev;
        };
    }, [full]);

    const segs = pts.slice(0, -1).map((a, i) => {
        const b = pts[i + 1];
        const down = b.price < a.price;
        const kind: Kind = b.kind === "proj" ? "proj" : down ? "down" : "up";
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const L = Math.hypot(dx, dy);
        const days = a.date && b.date ? daysBetween(a.date, b.date) : 0;
        return {
            key: i,
            kind,
            down,
            dashed: b.kind === "proj" || !!b.current,
            x1: a.x + (dx / L) * 9,
            y1: a.y + (dy / L) * 9,
            x2: b.x - (dx / L) * 15,
            y2: b.y - (dy / L) * 15,
            cx: (a.x + b.x) / 2,
            pct: (b.price / a.price - 1) * 100,
            line2: b.kind === "proj" ? "to reach" : b.current ? `${durShort(days)} so far` : durShort(days),
            star: b.kind === "proj" || !!b.current,
        };
    });

    const toggle = (k: Kind) => setHl((h) => (h === k ? null : k));

    const copyImage = async () => {
        if (!svgRef.current) throw new Error("no svg");
        return copyPngBlob(await svgToPng(svgRef.current, W, H_SVG), "btc-cycle-evolution.png");
    };

    const proj = model.projection;
    return (
        <div
            ref={boxRef}
            className={
                full
                    ? "fixed inset-0 z-50 flex flex-col justify-center overflow-auto bg-background p-6 pt-16"
                    : "relative overflow-x-auto rounded-xl border border-border bg-white/[0.02] p-4 pt-12"
            }
        >
            <div className={full ? "fixed right-4 top-4 z-[60] flex gap-2" : "absolute right-3 top-3 z-10 flex gap-2"}>
                {full && <CopyButton label="⧉ Copy image" onCopy={copyImage} />}
                <button
                    type="button"
                    onClick={full ? exitFull : enterFull}
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground transition-colors hover:border-primary hover:text-primary"
                >
                    {full ? "✕ Close" : "⛶ Full screen"}
                </button>
            </div>

            <svg
                ref={svgRef}
                viewBox={`0 0 ${W} ${H_SVG}`}
                xmlns="http://www.w3.org/2000/svg"
                fontFamily="-apple-system,Segoe UI,Roboto,sans-serif"
                className={full ? "h-auto w-full" : "h-auto w-full min-w-[900px]"}
                style={full ? { maxHeight: "calc(100vh - 170px)" } : undefined}
                onClick={() => setHl(null)}
            >
                <defs>
                    {(["arD", "arU", "arP"] as const).map((id) => (
                        <marker key={id} id={id} markerWidth="20" markerHeight="20" refX="15" refY="10" orient="auto" markerUnits="userSpaceOnUse">
                            <path d="M0,0 L20,10 L0,20 z" fill={id === "arD" ? COL.down : id === "arU" ? COL.up : COL.proj} />
                        </marker>
                    ))}
                </defs>

                {pts.map((p, i) => (
                    <line key={`g${i}`} x1={p.x} y1={p.y} x2={p.x} y2={356} stroke="rgba(255,255,255,0.08)" strokeDasharray="2 5" />
                ))}

                {segs.map((s) => {
                    const col = arrowColor(s.kind);
                    const on = hl === s.kind;
                    return (
                        <g
                            key={s.key}
                            opacity={hl && !on ? 0.2 : 1}
                            style={{ cursor: "pointer" }}
                            onClick={(e) => {
                                e.stopPropagation();
                                toggle(s.kind);
                            }}
                        >
                            <line
                                x1={s.x1}
                                y1={s.y1}
                                x2={s.x2}
                                y2={s.y2}
                                stroke={col}
                                strokeWidth={on ? 6 : 4.5}
                                strokeLinecap="round"
                                strokeDasharray={s.dashed ? "9 7" : undefined}
                                markerEnd={`url(#${s.kind === "proj" ? "arP" : s.down ? "arD" : "arU"})`}
                            />
                            <rect
                                x={s.cx - 44}
                                y={304}
                                width={88}
                                height={46}
                                rx={8}
                                fill={on ? TINT[s.kind] : "#14130f"}
                                stroke={col}
                                strokeOpacity={on ? 1 : 0.45}
                                strokeWidth={on ? 2.5 : 1}
                            />
                            <text x={s.cx} y={324} textAnchor="middle" fill={col} fontSize={15} fontWeight={700}>
                                {(s.down ? "↓ " : "↑ ") + pct(s.pct, s.down ? 1 : 0) + (s.star ? "*" : "")}
                            </text>
                            <text x={s.cx} y={342} textAnchor="middle" fill={COL.muted} fontSize={12}>
                                {s.line2}
                            </text>
                        </g>
                    );
                })}

                {pts.map((p, i) => {
                    const ath = p.kind === "ath";
                    const isProj = p.kind === "proj";
                    const col = isProj ? COL.proj : ath ? COL.ath : COL.low;
                    const d = p.date ? new Date(p.date + "T00:00:00Z") : null;
                    return (
                        <g key={`n${i}`}>
                            <circle cx={p.x} cy={p.y} r={7.5} fill={col} stroke="#181714" strokeWidth={2.5} />
                            {isProj && (
                                <circle
                                    cx={p.x}
                                    cy={p.y}
                                    r={18}
                                    fill="transparent"
                                    style={{ cursor: "help" }}
                                    {...bind(priceTip("Projected bottom", proj.bottom, model.cur.price, model.cur.lowPrice))}
                                />
                            )}
                            <text x={p.x} y={ath ? p.y - 14 : p.y + 26} textAnchor="middle" fill={isProj ? COL.proj : COL.text} fontSize={14} fontWeight={700}>
                                {fmtUsd(p.price)}
                            </text>
                            {isProj && (
                                <text x={p.x} y={p.y + 43} textAnchor="middle" fill={COL.muted} fontSize={11}>
                                    {pct(proj.drop)} from ATH
                                </text>
                            )}
                            <text x={p.x} y={378} textAnchor="middle" fill={isProj ? COL.proj : COL.text} fontSize={15} fontWeight={700}>
                                {isProj ? "Projected" : d?.getUTCFullYear()}
                            </text>
                            <text x={p.x} y={394} textAnchor="middle" fill={COL.muted} fontSize={12}>
                                {isProj ? `${model.rows.length}-cycle avg` : d ? MON[d.getUTCMonth()] : ""}
                            </text>
                            <text x={p.x} y={410} textAnchor="middle" fill={col} fontSize={11}>
                                {ath ? "ATH" : p.current ? "Low so far" : "Bottom"}
                            </text>
                        </g>
                    );
                })}
            </svg>
            <p className="mt-2 text-xs leading-relaxed text-faint">
                ↓ drop from ATH to bottom · ↑ rise from bottom to the next ATH · price axis is logarithmic · dashed = current cycle, not finished (*) · purple = projected
                bottom from the average drop of all finished cycles (hover it for details) · click a green or red box to highlight all rises or all drops, click again to reset
            </p>
            {tipEl}
        </div>
    );
}
