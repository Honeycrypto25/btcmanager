"use client";

import { useCallback, useState } from "react";
import MiningSplit from "@/app/btc/mining/MiningSplit";
import PasswordGate from "./PasswordGate";

/** The password form, then the read-only Mining split. Going back to the form when the access ends. */
export default function ShareShell({ token, unlocked }: { token: string; unlocked: boolean }) {
    const [open, setOpen] = useState(unlocked);
    const lock = useCallback(() => setOpen(false), []);
    if (!open) return <PasswordGate token={token} onUnlocked={() => setOpen(true)} />;
    return (
        <main className="mx-auto max-w-[1180px] px-4 py-8">
            {/* a visitor refreshes every minute: the owner's page refreshes faster */}
            <MiningSplit readOnly dataUrl={`/api/mining/share/${token}/data?live=1`} historyUrl={`/api/mining/share/${token}/history`} periodsUrl={`/api/mining/share/${token}/periods`} refreshMs={60000} onLocked={lock} />
        </main>
    );
}
