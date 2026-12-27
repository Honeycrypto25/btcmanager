"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Crown } from "lucide-react";
import { COUNTRIES, LimitError, keyOf, measure, type Country, type Overview, type Pool, type PoolView, type Samples } from "@/lib/mining/latency";
import LatencyHistory from "./LatencyHistory";

/**
 * How far each solo pool is from Romania and the UK, with averages and history. The hourly cron tests every pool;
 * "Test now" runs the same test from the browser, so it uses the visitor's own free Globalping limit.
 */

const API = "/api/mining/latency";
const NOTES: Record<string, string> = {
    "solo.mineshop.eu:3333": "Its stratum replies took about twice this long in our test.",
    "solo.atlaspool.io:3333": "Measured to a nearby relay, the pool itself may be further away.",
};

/** Gold, silver and bronze for the three fastest pools of a country. The place is also written, so colour is not the only sign. */
const CROWNS = ["#f5c542", "#c3c9d1", "#cd8a4b"];

const num = (ms: number) => (ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));

function Cell({ pool, country, testing, problem, place }: { pool: PoolView; country: Country; testing: boolean; problem?: string; /** 1 = fastest; 0 = not ranked */ place: number }) {
    const last = pool.last[country];
    const avg = pool.avg[country];
    return (
        <>
            {testing ? (
                <span className="block text-sm text-muted">Testing…</span>
            ) : problem ? (
                <span className="block text-sm text-red-400">{problem}</span>
            ) : !last ? (
                <span className="block text-sm text-muted">Not tested yet</span>
            ) : last.ms === null ? (
                <span className="block text-sm text-red-400">No answer</span>
            ) : (
                <>
                    <span className="flex flex-col items-end sm:flex-row sm:items-center sm:justify-end sm:gap-2">
                        {place >= 1 && place <= CROWNS.length && (
                            <span className="inline-flex items-center gap-0.5 text-xs font-semibold" style={{ color: CROWNS[place - 1] }} title={`Number ${place} in ${COUNTRIES.find((c) => c.code === country)?.name}`}>
                                <Crown className="h-4 w-4" fill="currentColor" aria-hidden />
                                <span className="sr-only">Place </span>
                                {place}
                            </span>
                        )}
                        <span className="font-mono text-lg font-semibold text-foreground">{num(last.ms)} ms</span>
                    </span>
                    {last.low !== null && last.high !== null && (
                        <span className="block text-xs text-muted">
                            {num(last.low)}–{num(last.high)} ms
                        </span>
                    )}
                    {last.answered < last.asked && (
                        <span className="block text-xs text-red-400">
                            {last.answered} of {last.asked} answered
                        </span>
                    )}
                </>
            )}
            <span className="mt-1.5 block text-xs text-muted">
                7 days <b className="font-mono font-semibold text-foreground">{avg?.d7 != null ? num(avg.d7) : "–"}</b>
            </span>
            <span className="block text-xs text-muted">
                30 days <b className="font-mono font-semibold text-foreground">{avg?.d30 != null ? num(avg.d30) : "–"}</b>
            </span>
        </>
    );
}

export default function PoolLatency({ canEdit }: { canEdit: boolean }) {
    const [data, setData] = useState<Overview | null>(null);
    const [failed, setFailed] = useState(false);
    const [testing, setTesting] = useState<string[]>([]);
    const [problems, setProblems] = useState<Record<string, string>>({});
    const [notice, setNotice] = useState("");
    const [open, setOpen] = useState<string | null>(null);
    const [version, setVersion] = useState(0);
    const [order, setOrder] = useState<Country>("RO");
    const [address, setAddress] = useState("");
    const [name, setName] = useState("");
    const [formError, setFormError] = useState("");
    const [saving, setSaving] = useState(false);
    const busy = testing.length > 0 || saving;

    const load = useCallback(async () => {
        try {
            const r = await fetch(API, { cache: "no-store" });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            setData((await r.json()) as Overview);
            setFailed(false);
        } catch {
            setFailed(true);
        }
    }, []);
    useEffect(() => {
        queueMicrotask(load);
    }, [load]);

    async function test(pools: Pool[]) {
        setTesting(pools.map(keyOf));
        setProblems({});
        setNotice("");
        const saves: Promise<void>[] = [];
        let unsaved = false;
        await measure(pools, (p, r) => {
            const key = keyOf(p);
            if (r instanceof Error) {
                setProblems((x) => ({ ...x, [key]: r.message }));
                if (r instanceof LimitError) setNotice("The free hourly limit is used up. Try again in an hour.");
            } else {
                const t = Date.now();
                const last = Object.fromEntries(COUNTRIES.map((c) => [c.code, { ...(r as Samples)[c.code], t }])) as PoolView["last"];
                setData((d) => d && { ...d, pools: d.pools.map((q) => (keyOf(q) === key ? { ...q, last } : q)) });
                saves.push(
                    fetch(API, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pool: key, samples: r }) }).then(
                        (res) => {
                            if (!res.ok) unsaved = true;
                        },
                        () => {
                            unsaved = true;
                        }
                    )
                );
            }
            setTesting((x) => x.filter((k) => k !== key));
        });
        await Promise.all(saves);
        if (unsaved) setNotice("Some results could not be saved to the history.");
        else await load();
        setVersion((v) => v + 1);
    }

    /** Sends a change of the list; returns the error text, or null when it worked. */
    async function change(url: string, init: RequestInit): Promise<string | null> {
        setSaving(true);
        try {
            const r = await fetch(url, init);
            if (!r.ok) return ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Could not save. Try again.";
            await load();
            return null;
        } catch {
            return "Could not save. Try again.";
        } finally {
            setSaving(false);
        }
    }

    async function add(e: React.FormEvent) {
        e.preventDefault();
        const before = new Set(data?.pools.map(keyOf));
        const text = address.trim().toLowerCase().replace(/^stratum\+tcp:\/\//, "").replace(/\/$/, "");
        const error = await change(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address, name }) });
        setFormError(error ?? "");
        if (error || before.has(text)) return;
        setAddress("");
        setName("");
        const at = text.lastIndexOf(":");
        await test([{ name, host: text.slice(0, at), port: Number(text.slice(at + 1)) }]);
    }

    async function remove(pool: Pool) {
        const error = await change(`${API}?pool=${encodeURIComponent(keyOf(pool))}`, { method: "DELETE" });
        setNotice(error ?? "");
    }

    if (!data) return <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted">{failed ? "Could not load the pools. Reload the page to try again." : "Loading pools…"}</p>;

    const now = (p: PoolView, c: Country) => p.last[c]?.ms ?? Infinity;
    const ranking = (c: Country) => [...data.pools].sort((a, b) => (now(a, c) === now(b, c) ? 0 : now(a, c) - now(b, c)));
    const places = Object.fromEntries(COUNTRIES.map((c) => [c.code, ranking(c.code).filter((p) => now(p, c.code) < Infinity).map(keyOf)])) as Record<Country, string[]>;
    const rows = testing.length ? data.pools : ranking(order);
    const tested = Math.max(0, ...data.pools.flatMap((p) => COUNTRIES.map((c) => p.last[c.code]?.t ?? 0)));
    const date = (t: number, time: boolean) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", ...(time ? { hour: "2-digit", minute: "2-digit" } : {}) });
    const input = "min-w-0 rounded-xl border border-border bg-background/50 px-3 py-2.5 text-sm text-foreground placeholder:text-muted";
    const link = "py-1 text-xs text-muted underline underline-offset-2 disabled:opacity-50";

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-semibold text-foreground">Pool latency</h1>
                    <p className="mt-1 text-sm text-muted" role="status">
                        {testing.length ? "Testing from Romania and the UK, this takes a few seconds…" : notice || (tested ? `Last test ${date(tested, true)}. Checked every hour.` : "Checked every hour from Romania and the UK.")}
                    </p>
                </div>
                {canEdit && (
                    <button type="button" onClick={() => test(data.pools)} disabled={busy} className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black transition hover:brightness-110 disabled:opacity-60">
                        {testing.length ? "Testing…" : "Test now"}
                    </button>
                )}
            </div>

            <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
                <table className="w-full text-left">
                    <thead>
                        <tr className="text-xs text-muted">
                            <th className="px-4 py-3 font-medium sm:px-5">Pool</th>
                            {COUNTRIES.map((c) => (
                                <th key={c.code} aria-sort={order === c.code ? "ascending" : "none"} className="px-3 py-3 text-right font-medium sm:px-5">
                                    <button type="button" onClick={() => setOrder(c.code)} title={`Order by ${c.name}`} className={`py-1 transition ${order === c.code ? "font-semibold text-primary-strong" : "hover:text-foreground"}`}>
                                        {c.name} <span aria-hidden>{order === c.code ? "↑" : "↕"}</span>
                                    </button>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((p) => {
                            const key = keyOf(p);
                            return (
                                <React.Fragment key={key}>
                                    <tr className="border-t border-border align-top">
                                        <td className="px-4 py-3 sm:px-5">
                                            <span className="text-sm font-semibold text-foreground">{p.name}</span>
                                            <span className="block break-all font-mono text-xs text-muted">{key}</span>
                                            <span className="mt-1 block text-xs text-muted">
                                                Tests: <b className="font-mono font-semibold text-foreground">{p.tests.d7}</b> in 7 days, <b className="font-mono font-semibold text-foreground">{p.tests.d30}</b> in 30 days
                                            </span>
                                            {NOTES[key] && <span className="mt-1 block text-xs text-muted">{NOTES[key]}</span>}
                                            <span className="mt-1 flex gap-4">
                                                <button type="button" aria-expanded={open === key} aria-label={`History of ${p.name}`} onClick={() => setOpen(open === key ? null : key)} className={`${link} hover:text-foreground`}>
                                                    {open === key ? "Hide history" : "History"}
                                                </button>
                                                {canEdit && (
                                                    <button type="button" aria-label={`Remove ${p.name}`} onClick={() => remove(p)} disabled={busy} className={`${link} hover:text-red-400`}>
                                                        Remove
                                                    </button>
                                                )}
                                            </span>
                                        </td>
                                        {COUNTRIES.map((c) => (
                                            <td key={c.code} className="whitespace-nowrap px-3 py-3 text-right sm:px-5">
                                                <Cell pool={p} country={c.code} testing={testing.includes(key)} problem={problems[key]} place={testing.length ? 0 : places[c.code].indexOf(key) + 1} />
                                            </td>
                                        ))}
                                    </tr>
                                    {open === key && (
                                        <tr>
                                            <td colSpan={COUNTRIES.length + 1} className="px-4 pb-4 sm:px-5">
                                                <LatencyHistory pool={key} version={version} />
                                            </td>
                                        </tr>
                                    )}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {canEdit && (
                <form onSubmit={add} className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
                    <h2 className="text-[15px] font-semibold text-foreground">Add a pool</h2>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <input value={address} onChange={(e) => setAddress(e.target.value)} aria-label="Pool address" placeholder="pool.example.com:3333" autoComplete="off" autoCapitalize="none" spellCheck={false} className={`${input} sm:flex-[2]`} />
                        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Name (optional)" placeholder="Name (optional)" maxLength={40} autoComplete="off" className={`${input} sm:flex-1`} />
                        <button type="submit" disabled={busy} className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-foreground transition hover:border-primary disabled:opacity-60">
                            Add and test
                        </button>
                    </div>
                    <p className="mt-2 text-xs text-red-400 empty:hidden" role="alert">
                        {formError}
                    </p>
                </form>
            )}

            <div className="space-y-1 text-xs text-muted">
                <p>Fastest first. Tap Romania or UK to order by that country. Crowns mark the three fastest pools of the last test in each country.</p>
                <p>The big number is the middle result of the last test, from 5 home connections in Romania and 5 in the UK, with the fastest and slowest under it. It is the time to connect to the mining port, not the full stratum reply.</p>
                <p>
                    7 days and 30 days are averages of all tests in that period. One test measures both countries; the hourly checks and Test now both count.
                    {data.since ? ` The history starts on ${date(data.since, false)}.` : ""}
                </p>
            </div>
        </div>
    );
}
