"use client";

import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Share2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/core";

interface Link {
    id: string;
    label: string | null;
    token: string;
    createdAt: string;
    lastOpenedAt: string | null;
    locked: boolean;
}

const urlOf = (token: string) => `${window.location.origin}/share/mining/${token}`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }) : "never");

/** A password that is easy to read out loud: no 0/O or 1/l/I. */
function randomPassword(): string {
    const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const a = new Uint32Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (n) => chars[n % chars.length]).join("");
}

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

/** The Share button of the Mining split page (admin only): creates read-only links protected by a password. */
export default function ShareManager() {
    const [open, setOpen] = useState(false);
    const [links, setLinks] = useState<Link[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [label, setLabel] = useState("");
    const [password, setPassword] = useState("");
    const [created, setCreated] = useState<{ url: string; password: string } | null>(null);
    const [changing, setChanging] = useState<{ id: string; password: string } | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const [reload, setReload] = useState(0);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        (async () => {
            try {
                const r = await fetch("/api/mining/share", { cache: "no-store" });
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const j = (await r.json()) as { links: Link[] };
                if (!cancelled) {
                    setLinks(j.links);
                    setError(null);
                }
            } catch (e) {
                if (!cancelled) setError((e as Error).message);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, reload]);

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [open]);

    async function call(method: string, url: string, body?: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> {
        const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
        const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok) setError(String(json.error ?? `HTTP ${r.status}`));
        return { ok: r.ok, json };
    }

    async function create() {
        setBusy(true);
        setError(null);
        try {
            const { ok, json } = await call("POST", "/api/mining/share", { label, password });
            if (ok) {
                setCreated({ url: urlOf(String(json.token)), password });
                setLabel("");
                setPassword("");
                setReload((n) => n + 1);
            }
        } finally {
            setBusy(false);
        }
    }

    async function savePassword() {
        if (!changing) return;
        setBusy(true);
        setError(null);
        try {
            const { ok } = await call("PATCH", "/api/mining/share", { id: changing.id, password: changing.password });
            if (ok) {
                setCreated({ url: urlOf(links?.find((l) => l.id === changing.id)?.token ?? ""), password: changing.password });
                setChanging(null);
                setReload((n) => n + 1);
            }
        } finally {
            setBusy(false);
        }
    }

    async function remove(id: string) {
        setBusy(true);
        setError(null);
        try {
            const { ok } = await call("DELETE", `/api/mining/share?id=${encodeURIComponent(id)}`);
            if (ok) {
                setConfirmDelete(null);
                setReload((n) => n + 1);
            }
        } finally {
            setBusy(false);
        }
    }

    async function copy(key: string, text: string) {
        if (await copyText(text)) {
            setCopied(key);
            setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
        }
    }

    const input = "w-full rounded-[9px] border border-border-strong bg-background px-2.5 py-1.5 text-[13px] text-foreground outline-none focus:border-primary";

    return (
        <>
            <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
                <Share2 className="h-3.5 w-3.5" aria-hidden /> Share
            </Button>
            {open && (
                <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
                    <div role="dialog" aria-modal="true" aria-label="Share this page" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border-strong bg-surface p-5 shadow-[0_30px_80px_rgba(0,0,0,.6)]">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h2 className="font-display text-lg font-semibold text-foreground">Share this page</h2>
                                <p className="mt-1 text-xs text-muted">A read-only link. Whoever has it needs the password, sees the hashrate, work and names of the partners, and cannot change anything.</p>
                            </div>
                            <button className="rounded-md p-1 text-muted hover:text-foreground" aria-label="Close" onClick={() => setOpen(false)}>
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        {error && (
                            <p role="alert" className="mt-3 text-xs text-rose-300">
                                {error}
                            </p>
                        )}

                        {created && (
                            <div className="mt-4 space-y-2 rounded-xl border border-emerald-400/30 bg-emerald-400/[0.06] p-3 text-xs">
                                <p className="font-medium text-emerald-300">Ready. Send the link and the password separately, for example in two messages.</p>
                                <div className="flex items-center gap-2">
                                    <input readOnly aria-label="Link" className={`${input} font-mono`} value={created.url} onFocus={(e) => e.target.select()} />
                                    <Button variant="ghost" size="sm" onClick={() => copy("new-url", created.url)}>
                                        {copied === "new-url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy
                                    </Button>
                                </div>
                                <div className="flex items-center gap-2">
                                    <input readOnly aria-label="Password" className={`${input} font-mono`} value={created.password} onFocus={(e) => e.target.select()} />
                                    <Button variant="ghost" size="sm" onClick={() => copy("new-pw", created.password)}>
                                        {copied === "new-pw" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy
                                    </Button>
                                </div>
                                <p className="text-muted">The password is shown only now. Only its hash is stored.</p>
                            </div>
                        )}

                        <div className="mt-5 space-y-2.5 border-t border-border pt-4">
                            <h3 className="text-sm font-medium text-foreground">New link</h3>
                            <input className={input} placeholder="Name, for example Friends (optional)" aria-label="Name" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
                            <div className="flex items-center gap-2">
                                <input className={`${input} font-mono`} placeholder="Password (at least 8 characters)" aria-label="New password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
                                <Button variant="ghost" size="sm" onClick={() => setPassword(randomPassword())}>
                                    Generate
                                </Button>
                            </div>
                            <Button size="sm" disabled={busy || password.length < 8} onClick={create}>
                                Create link
                            </Button>
                        </div>

                        <div className="mt-5 border-t border-border pt-4">
                            <h3 className="mb-2 text-sm font-medium text-foreground">Links</h3>
                            {links === null && !error && <p className="text-xs text-muted">Loading…</p>}
                            {links?.length === 0 && <p className="text-xs text-muted">No links yet.</p>}
                            <ul className="space-y-2.5">
                                {links?.map((l) => (
                                    <li key={l.id} className="rounded-xl border border-border bg-surface-strong p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="truncate text-sm font-medium text-foreground">{l.label ?? "Link"}</p>
                                                <p className="text-[11px] text-muted">
                                                    Created {when(l.createdAt)} · last opened {when(l.lastOpenedAt)}
                                                    {l.locked && <span className="ml-1.5 text-amber-300">· locked after wrong passwords</span>}
                                                </p>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-1">
                                                <Button variant="ghost" size="sm" onClick={() => copy(l.id, urlOf(l.token))}>
                                                    {copied === l.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy link
                                                </Button>
                                                <Button variant="ghost" size="sm" onClick={() => setChanging({ id: l.id, password: "" })}>
                                                    <KeyRound className="h-3.5 w-3.5" aria-hidden /> New password
                                                </Button>
                                                {confirmDelete === l.id ? (
                                                    <>
                                                        <Button variant="danger" size="sm" disabled={busy} onClick={() => remove(l.id)}>
                                                            Yes, delete
                                                        </Button>
                                                        <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>
                                                            No
                                                        </Button>
                                                    </>
                                                ) : (
                                                    <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(l.id)}>
                                                        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                        {changing?.id === l.id && (
                                            <div className="mt-2.5 flex items-center gap-2 border-t border-border pt-2.5">
                                                <input className={`${input} font-mono`} placeholder="New password" aria-label="Password for this link" autoComplete="off" value={changing.password} onChange={(e) => setChanging({ ...changing, password: e.target.value })} />
                                                <Button variant="ghost" size="sm" onClick={() => setChanging({ ...changing, password: randomPassword() })}>
                                                    Generate
                                                </Button>
                                                <Button size="sm" disabled={busy || changing.password.length < 8} onClick={savePassword}>
                                                    Save
                                                </Button>
                                                <Button variant="ghost" size="sm" onClick={() => setChanging(null)}>
                                                    Cancel
                                                </Button>
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-3 text-[11px] text-faint">Five wrong passwords lock a link for 15 minutes. A new password signs everyone out. Deleting a link ends it at once.</p>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
