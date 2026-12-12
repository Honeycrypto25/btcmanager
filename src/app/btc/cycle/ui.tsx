"use client";

import React, { useEffect, useRef, useState } from "react";
import { COPY_MESSAGES, type CopyResult } from "./export";

// Palette shared with the rest of the BTC pages.
export const COL = {
    up: "#52c98a",
    down: "#e5605a",
    proj: "#a78bfa",
    ath: "#d6a24c",
    low: "#5aa9e6",
    text: "#f0eee6",
    muted: "#8c8a80",
    line: "rgba(255,255,255,0.1)",
} as const;

export const cUp = "text-[#52c98a]";
export const cDown = "text-[#e5605a]";
export const cProj = "text-violet-400";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
    return <div className={`rounded-xl border border-border bg-white/[0.02] p-4 ${className}`}>{children}</div>;
}

export function Stat({ title, value, valueClass = "text-foreground", sub }: { title: string; value: React.ReactNode; valueClass?: string; sub?: React.ReactNode }) {
    return (
        <Card className="flex flex-col gap-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-faint">{title}</div>
            <div className={`font-num text-2xl font-medium leading-tight ${valueClass}`}>{value}</div>
            {sub && <div className="text-sm text-muted">{sub}</div>}
        </Card>
    );
}

export function H2({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
    return (
        <div className="mb-3 mt-8 flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-base font-medium text-foreground">{children}</h2>
            {right}
        </div>
    );
}

export function Note({ children }: { children: React.ReactNode }) {
    return <p className="mt-2 text-xs leading-relaxed text-faint">{children}</p>;
}

/** Collapsed by default; opened only when needed. */
export function Legend({ items }: { items: [string, React.ReactNode][] }) {
    return (
        <details className="mt-8 rounded-xl border border-border bg-white/[0.02] px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-primary">Legend: what each item means</summary>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm md:grid-cols-[minmax(140px,220px)_1fr]">
                {items.map(([term, text]) => (
                    <React.Fragment key={term}>
                        <dt className="font-medium text-foreground">{term}</dt>
                        <dd className="text-muted">{text}</dd>
                    </React.Fragment>
                ))}
            </dl>
        </details>
    );
}

/** Hover tooltip that follows the mouse. Usage: const { bind, el } = useTip(); <span {...bind("text")}/> ... {el} */
export function useTip() {
    const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
    const bind = (text: string) => ({
        onMouseEnter: (e: React.MouseEvent) => setTip({ text, x: e.clientX, y: e.clientY }),
        onMouseMove: (e: React.MouseEvent) => setTip({ text, x: e.clientX, y: e.clientY }),
        onMouseLeave: () => setTip(null),
    });
    const el = tip ? (
        <div
            className="pointer-events-none fixed z-[100] max-w-[300px] whitespace-pre-line rounded-lg border border-primary bg-background px-3 py-2 text-xs leading-relaxed text-foreground shadow-xl"
            style={{ left: Math.max(8, Math.min(tip.x + 14, window.innerWidth - 320)), top: tip.y + 16 }}
        >
            {tip.text}
        </div>
    ) : null;
    return { bind, el };
}

/** Underlined-with-dots value that shows a tooltip. */
export function Tipped({ text, bind, children }: { text: string; bind: (t: string) => object; children: React.ReactNode }) {
    return (
        <span {...bind(text)} className="cursor-help border-b border-dotted border-muted">
            {children}
        </span>
    );
}

export function CopyButton({ label, onCopy, className = "" }: { label: string; onCopy: () => Promise<CopyResult>; className?: string }) {
    const [msg, setMsg] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
        () => () => {
            if (timer.current) clearTimeout(timer.current);
        },
        []
    );
    const run = async () => {
        let r: CopyResult;
        try {
            r = await onCopy();
        } catch {
            r = "error";
        }
        setMsg(COPY_MESSAGES[r]);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setMsg(null), 2400);
    };
    return (
        <button
            type="button"
            onClick={run}
            className={`rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground transition-colors hover:border-primary hover:text-primary ${className}`}
        >
            {msg ?? label}
        </button>
    );
}
