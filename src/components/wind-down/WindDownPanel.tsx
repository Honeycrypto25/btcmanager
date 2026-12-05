"use client";

import React, { useCallback, useState, useTransition } from "react";
import { Card, Button, cn } from "@/components/ui/core";
import {
    previewWindDown,
    runWindDownStep,
    previewBridgeAction,
    runBridgeAction,
    bridgeStatusAction,
    fundGasAction,
} from "@/app/actions/wind-down";
import type { WindDownPreview } from "@/lib/wind-down";
import type { BridgePreview } from "@/lib/wind-down/bridge";

type Step = "disable" | "cancel" | "sell";

const fmt = (n: number, d = 6) => n.toLocaleString("en-US", { maximumFractionDigits: d });
const usd = (n: number | null) => (n === null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

/**
 * Admin-only staged wind-down: each step shows what it will do, then needs its
 * own confirmation. Nothing here moves funds off the bot wallet — step 3 only
 * swaps to a stablecoin; bridging to Solana is a separate, later step.
 */
export function WindDownPanel({ chain }: { chain: "base" | "bnb" }) {
    const [preview, setPreview] = useState<WindDownPreview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [log, setLog] = useState<string[]>([]);
    const [confirming, setConfirming] = useState<Step | null>(null);
    const [includeNative, setIncludeNative] = useState(true);
    const [reserve, setReserve] = useState<number>(chain === "base" ? 0.0005 : 0.004);
    const [pending, start] = useTransition();
    const [open, setOpen] = useState(false);

    const refresh = useCallback(() => {
        setError(null);
        previewWindDown(chain).then((r) => {
            if ("error" in r) setError(r.error);
            else setPreview(r);
        });
    }, [chain]);

    function toggle() {
        if (!open && !preview) refresh();
        setOpen((v) => !v);
    }

    function run(step: Step) {
        setConfirming(null);
        setLog([]);
        start(async () => {
            const r = await runWindDownStep(chain, step, { includeNative, gasReserve: reserve });
            setLog(r.log);
            refresh();
        });
    }

    const [bridgeAmount, setBridgeAmount] = useState(5);
    const [gasAmount, setGasAmount] = useState(3);
    const [quote, setQuote] = useState<BridgePreview | null>(null);
    const [bridgeTx, setBridgeTx] = useState<string>("");
    const [bridgeInfo, setBridgeInfo] = useState<string | null>(null);
    const [confirmGas, setConfirmGas] = useState(false);

    function doQuote() {
        setLog([]);
        setBridgeInfo(null);
        start(async () => {
            const r = await previewBridgeAction(chain, bridgeAmount);
            if ("error" in r) {
                setQuote(null);
                setLog([r.error]);
            } else setQuote(r);
        });
    }

    function doBridge() {
        setLog([]);
        start(async () => {
            const r = await runBridgeAction(chain, bridgeAmount);
            setLog(r.log);
            if (r.txHash) setBridgeTx(r.txHash);
            setQuote(null);
            refresh();
        });
    }

    function doStatus() {
        start(async () => {
            setBridgeInfo(await bridgeStatusAction(chain, bridgeTx));
        });
    }

    function doFundGas() {
        setConfirmGas(false);
        setLog([]);
        start(async () => {
            const r = await fundGasAction(chain, gasAmount);
            setLog(r.log);
            refresh();
        });
    }

    const p = preview;
    const liveOrders = p?.orders.filter((o) => o.live !== false) ?? [];

    const steps: { id: Step; title: string; detail: string; done: boolean }[] = p
        ? [
              {
                  id: "disable",
                  title: "1. Oprește botul și retragerea lunară",
                  detail: "Dezactivează cumpărările zilnice și sweep-ul. Se poate reactiva din setări.",
                  done: !p.settings.enabled && !p.settings.sweepEnabled,
              },
              {
                  id: "cancel",
                  title: `2. Anulează ordinele deschise (${liveOrders.length})`,
                  detail: `Fiecare anulare e o tranzacție on-chain și costă puțin ${p.nativeSymbol}.`,
                  done: liveOrders.length === 0,
              },
              {
                  id: "sell",
                  title: `3. Vinde ${p.wrappedSymbol}${includeNative ? ` + ${p.nativeSymbol}` : ""} în ${p.stableSymbol}`,
                  detail: `Swap prin 1inch, doar în rețeaua ${p.label}. Banii rămân în portofelul botului.`,
                  done: p.wrapped * (p.priceUsd ?? 0) < 1 && (!includeNative || p.native <= p.gasReserve * 1.2),
              },
          ]
        : [];

    return (
        <Card className="space-y-3 border-amber-400/20">
            <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-medium text-foreground">Închidere bot ({chain === "base" ? "Base" : "BNB"}) — pas cu pas</h2>
                <Button size="sm" variant="outline" onClick={toggle}>
                    {open ? "Ascunde" : "Deschide"}
                </Button>
            </div>

            {open && (
                <>
                    {error && <p className="text-sm text-red-300">{error}</p>}
                    {!p && !error && <p className="text-sm text-faint">Se încarcă soldurile...</p>}
                    {p && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                                <div><div className="text-faint text-xs">{p.nativeSymbol} (taxe)</div>{fmt(p.native)}</div>
                                <div><div className="text-faint text-xs">{p.wrappedSymbol}</div>{fmt(p.wrapped)}</div>
                                <div><div className="text-faint text-xs">{p.stableSymbol}</div>{fmt(p.stable, 2)}</div>
                                <div><div className="text-faint text-xs">Vandabil estimat</div>{usd(p.sellableUsd)}</div>
                            </div>
                            <p className="text-xs text-faint break-all">Portofel: {p.address} · preț {p.nativeSymbol}: {usd(p.priceUsd)}</p>
                            {p.pendingLotsWithoutOrder > 0 && (
                                <p className="text-xs text-amber-300">{p.pendingLotsWithoutOrder} loturi fără ordin de vânzare (tokenii lor se vând la pasul 3).</p>
                            )}
                            {p.warnings.map((w) => (
                                <p key={w} className="text-xs text-amber-300">{w}</p>
                            ))}

                            <div className="flex flex-wrap items-center gap-4 text-sm">
                                <label className="flex items-center gap-2 text-muted">
                                    <input type="checkbox" checked={includeNative} onChange={(e) => setIncludeNative(e.target.checked)} className="h-4 w-4 accent-primary" />
                                    Vinde și {p.nativeSymbol} nativ
                                </label>
                                <label className="flex items-center gap-2 text-muted">
                                    Rezervă taxe ({p.nativeSymbol})
                                    <input
                                        type="number"
                                        step="any"
                                        value={reserve}
                                        onChange={(e) => setReserve(Number(e.target.value))}
                                        className="w-24 bg-white/[0.04] border border-border rounded-lg p-1 text-foreground text-sm"
                                    />
                                </label>
                            </div>

                            {p.orders.length > 0 && (
                                <ul className="text-xs text-muted space-y-1">
                                    {p.orders.map((o) => (
                                        <li key={o.hash}>
                                            {o.kind === "SELL" ? "Vânzare" : "Cumpărare"} {o.hash.slice(0, 12)}… {o.usd ? `(~${usd(o.usd)})` : ""} ·{" "}
                                            <span className={cn(o.live === false ? "text-faint" : "text-emerald-300")}>
                                                {o.live === null ? "necunoscut" : o.live ? "activ" : "nu mai e activ"}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}

                            <div className="space-y-2">
                                {steps.map((s) => (
                                    <div key={s.id} className="rounded-xl border border-white/[0.06] p-3 flex flex-wrap items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="text-sm text-foreground">
                                                {s.title} {s.done && <span className="text-emerald-300 text-xs">· făcut</span>}
                                            </div>
                                            <div className="text-xs text-faint">{s.detail}</div>
                                        </div>
                                        {confirming === s.id ? (
                                            <div className="flex items-center gap-2">
                                                <Button size="sm" variant="primary" disabled={pending} onClick={() => run(s.id)}>
                                                    Confirm
                                                </Button>
                                                <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                                                    Renunță
                                                </Button>
                                            </div>
                                        ) : (
                                            <Button size="sm" variant="secondary" disabled={pending} onClick={() => setConfirming(s.id)}>
                                                {pending ? "Se execută..." : "Execută"}
                                            </Button>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <div className="rounded-xl border border-white/[0.06] p-3 space-y-3">
                                <div>
                                    <div className="text-sm text-foreground">4. Bridge spre portofelul botului Solana (USDC)</div>
                                    <div className="text-xs text-faint">
                                        Destinația e adresa botului Solana, citită de server, nu poate fi schimbată de aici. Începe cu o sumă mică de test.
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                                    <span>Alimentare gaz:</span>
                                    <input type="number" step="any" value={gasAmount} onChange={(e) => setGasAmount(Number(e.target.value))} className="w-20 bg-white/[0.04] border border-border rounded-lg p-1 text-foreground text-sm" />
                                    <span>{p.stableSymbol} → {p.nativeSymbol}</span>
                                    {confirmGas ? (
                                        <>
                                            <Button size="sm" variant="primary" disabled={pending} onClick={doFundGas}>Confirm</Button>
                                            <Button size="sm" variant="ghost" onClick={() => setConfirmGas(false)}>Renunță</Button>
                                        </>
                                    ) : (
                                        <Button size="sm" variant="secondary" disabled={pending} onClick={() => setConfirmGas(true)}>Execută</Button>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
                                    <span>Sumă bridge:</span>
                                    <input type="number" step="any" value={bridgeAmount} onChange={(e) => { setBridgeAmount(Number(e.target.value)); setQuote(null); }} className="w-24 bg-white/[0.04] border border-border rounded-lg p-1 text-foreground text-sm" />
                                    <span>{p.stableSymbol}</span>
                                    <Button size="sm" variant="secondary" disabled={pending} onClick={doQuote}>Previzualizează cotația</Button>
                                </div>

                                {quote && (
                                    <div className="text-xs text-muted space-y-1 border-t border-white/[0.06] pt-2">
                                        <div>Trimiți {quote.amountUsd} {p.stableSymbol} → primești ~{quote.receiveUsdc.toFixed(2)} USDC (minim {quote.receiveMinUsdc.toFixed(2)}) prin {quote.tool}.</div>
                                        <div>Taxe estimate: ~${quote.feesUsd.toFixed(2)}{quote.durationSec ? ` · timp estimat ~${Math.round(quote.durationSec / 60)} min` : ""}.</div>
                                        <div className="break-all">Destinație Solana: {quote.solanaAddress}</div>
                                        <Button size="sm" variant="primary" disabled={pending} onClick={doBridge}>
                                            Confirm bridge
                                        </Button>
                                    </div>
                                )}

                                {bridgeTx && (
                                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                                        <span className="break-all">Ultimul bridge: {bridgeTx}</span>
                                        <Button size="sm" variant="ghost" disabled={pending} onClick={doStatus}>Verifică starea bridge-ului</Button>
                                        {bridgeInfo && <span className="text-foreground">{bridgeInfo}</span>}
                                    </div>
                                )}
                            </div>
                            <Button size="sm" variant="ghost" onClick={refresh} disabled={pending}>
                                Reîmprospătează soldurile
                            </Button>
                        </>
                    )}
                    {log.length > 0 && (
                        <ul className="text-xs text-muted space-y-1 break-all border-t border-white/[0.06] pt-2">
                            {log.map((l, i) => (
                                <li key={i}>{l}</li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </Card>
    );
}
