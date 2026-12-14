"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/core";

/** Asks for the password of a share link. */
export default function PasswordGate({ token, onUnlocked }: { token: string; onUnlocked: () => void }) {
    const [password, setPassword] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        if (busy || !password) return;
        setBusy(true);
        setError(null);
        try {
            const r = await fetch("/api/mining/share/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, password }) });
            const j = (await r.json().catch(() => ({}))) as { error?: string };
            if (!r.ok) {
                setError(j.error ?? `HTTP ${r.status}`);
                setPassword("");
                return;
            }
            onUnlocked();
        } catch {
            setError("Could not reach the server. Try again.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <main className="grid min-h-screen place-items-center px-4">
            <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-border bg-gradient-to-b from-surface-strong to-surface p-6 text-center shadow-[0_20px_60px_rgba(0,0,0,.45)]">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-primary/15 text-primary-strong">
                    <Lock className="h-5 w-5" aria-hidden />
                </span>
                <h1 className="mt-4 font-display text-xl font-semibold text-foreground">Private page</h1>
                <p className="mt-1.5 text-sm text-muted">Enter the password you were given to see the mining split.</p>
                <input
                    type="password"
                    autoFocus
                    autoComplete="current-password"
                    aria-label="Password"
                    placeholder="Password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-5 w-full rounded-[10px] border border-border-strong bg-background px-3.5 py-2.5 text-center text-sm text-foreground outline-none focus:border-primary"
                />
                {error && (
                    <p role="alert" className="mt-3 text-xs text-rose-300">
                        {error}
                    </p>
                )}
                <Button type="submit" className="mt-4 w-full" disabled={busy || !password}>
                    {busy ? "Checking…" : "Open"}
                </Button>
                <p className="mt-4 text-[11px] text-faint">Read-only. Nothing on this page can be changed.</p>
            </form>
        </main>
    );
}
