"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card } from "@/components/ui/core";
import { geodMigrationStatusAction, geodMigrationStepAction, type GeodStep } from "@/app/actions/geod-migrate";
import type { MigrationStatus } from "@/lib/geod/migrate";

const usd = (n: number) => `$${n.toFixed(2)}`;

function Row({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
    return (
        <div className="flex justify-between gap-3 border-t border-border py-1.5 text-sm">
            <span className="text-muted">{label}</span>
            <span className={`text-right font-mono ${bad ? "text-red-400" : "text-foreground"}`}>{value}</span>
        </div>
    );
}

export default function MigrateClient() {
    const [status, setStatus] = useState<MigrationStatus | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<GeodStep | null>(null);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(async () => {
        try {
            setStatus(await geodMigrationStatusAction());
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the server
        void load();
    }, [load]);

    const run = async (step: GeodStep, question?: string) => {
        if (question && !window.confirm(question)) return;
        setBusy(step);
        setMessage(null);
        try {
            const r = await geodMigrationStepAction(step);
            setMessage({ ok: r.ok, text: r.message });
        } catch (e) {
            setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
        }
        await load();
        setBusy(null);
    };

    if (error) return <p className="p-6 text-sm text-red-400">{error}</p>;
    if (!status) return <p className="p-6 text-sm text-muted">Se încarcă…</p>;

    const s = status;
    const sol = "error" in s.solana ? null : s.solana;
    const poly = "error" in s.polygon ? null : s.polygon;
    const sent = !!s.transfer?.burnTxHash;
    const arrived = !!s.transfer?.arrived;
    const done = s.chain === "solana";
    const need = s.pendingPolygonUsdc + (s.feeUsdc ?? 0);

    const steps: { key: GeodStep; title: string; text: string; button: string; enabled: boolean; done: boolean; confirm?: string }[] = [
        {
            key: "pause",
            title: "1. Oprește botul GEOD pe Polygon",
            text: "Nu mai vinde și nu mai pune ordine pe Polygon. MYST nu este atins.",
            button: "Oprește botul",
            enabled: s.chain === "polygon" && !!sol,
            done: s.chain !== "polygon",
        },
        {
            key: "cancel",
            title: "2. Anulează ordinele de răscumpărare",
            text: `Deschise pe Polygon: ${s.openPolygon}. Se anulează câte 6 (consumă puțin POL); apasă până rămân 0. Cele executate între timp sunt închise normal.`,
            button: "Anulează următoarele ordine",
            enabled: s.chain === "migrating" && s.openPolygon > 0,
            done: s.chain !== "polygon" && s.openPolygon === 0,
        },
        {
            key: "send",
            title: "3. Trimite USDC pe Solana",
            text: `${usd(s.pendingPolygonUsdc)} USDC pentru ${s.pendingPolygon} loturi, plus comision Circle ${s.feeUsdc === null ? "?" : usd(s.feeUsdc)}. Se trimite o singură dată.`,
            button: "Trimite USDC",
            enabled: s.chain === "migrating" && s.openPolygon === 0 && s.pendingPolygon > 0 && !sent,
            done: sent,
            confirm: `Trimit ${usd(s.pendingPolygonUsdc)} USDC din wallet-ul Polygon către ${sol?.address}. Comision ${s.feeUsdc === null ? "?" : usd(s.feeUsdc)}. Transferul nu poate fi anulat. Continui?`,
        },
        {
            key: "confirm",
            title: "4. Confirmă sosirea pe Solana",
            text: "De obicei câteva minute. Abia după confirmare loturile trec pe Solana.",
            button: "Verifică sosirea",
            enabled: sent && !arrived,
            done: arrived,
        },
        {
            key: "place",
            title: "5. Pune ordinele pe Solana",
            text: `Aceleași prețuri și cantități. De pus: ${s.pendingSolana}; puse: ${s.openSolana}. Câte 6 la o apăsare.`,
            button: "Pune următoarele ordine",
            enabled: arrived && !done,
            done,
        },
    ];

    return (
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6">
            <div>
                <h1 className="font-display text-2xl font-medium text-foreground">Mutare GEOD pe Solana</h1>
                <p className="text-sm text-muted">Profitul ciclurilor închise pe Solana se transformă în cbBTC și intră în poziția Jupiter Lend #1327.</p>
            </div>

            <Card>
                <h2 className="mb-1 text-[15px] font-semibold text-foreground">Înainte să începi</h2>
                {sol ? (
                    <>
                        <Row label="Wallet GEOD (Solana)" value={sol.address} />
                        <Row label="SOL pentru comisioane" value={sol.sol.toFixed(4)} bad={sol.sol < 0.01} />
                        <Row label="USDC pe Solana" value={usd(sol.usdc)} />
                        <Row label="GEOD pe Solana" value={sol.geod.toFixed(2)} />
                    </>
                ) : (
                    <p className="text-sm text-red-400">{(s.solana as { error: string }).error}</p>
                )}
                {poly ? (
                    <>
                        <Row label="USDC pe Polygon" value={usd(poly.usdc)} bad={!sent && poly.usdc < need} />
                        <Row label="din care rezervat pentru MYST" value={usd(poly.otherReserved)} />
                        <Row label="POL pentru comisioane" value={poly.pol.toFixed(4)} bad={poly.pol < 0.5 && s.openPolygon > 0} />
                        <Row label="GEOD rămas pe Polygon" value={poly.geod.toFixed(2)} />
                        {poly.geod >= 1 && (
                            <p className="mt-2 text-xs text-amber-300">
                                GEOD-ul de pe Polygon nu se mută de aici: mută-l tu prin{" "}
                                <a className="underline" href="https://sol.geodnet.com" target="_blank" rel="noreferrer">
                                    sol.geodnet.com
                                </a>{" "}
                                către wallet-ul GEOD, înainte de 28 februarie 2027.
                            </p>
                        )}
                    </>
                ) : (
                    <p className="text-sm text-red-400">{(s.polygon as { error: string }).error}</p>
                )}
            </Card>

            {message && (
                <p className={`rounded-lg border px-3 py-2 text-sm ${message.ok ? "border-emerald-500/30 text-emerald-300" : "border-red-500/30 text-red-300"}`} data-testid="step-message">
                    {message.text}
                </p>
            )}

            {steps.map((st) => (
                <Card key={st.key}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                            <h2 className="text-[15px] font-semibold text-foreground">
                                {st.done ? "✓ " : ""}
                                {st.title}
                            </h2>
                            <p className="text-sm text-muted">{st.text}</p>
                        </div>
                        <Button onClick={() => run(st.key, st.confirm)} disabled={!st.enabled || busy !== null} data-testid={`step-${st.key}`}>
                            {busy === st.key ? "Se lucrează…" : st.button}
                        </Button>
                    </div>
                </Card>
            ))}

            {s.chain === "migrating" && !sent && (
                <button className="text-xs text-muted underline" onClick={() => run("resume", "Renunți la mutare și repornești botul pe Polygon?")} disabled={busy !== null}>
                    Renunț: repornește botul pe Polygon
                </button>
            )}
            {done && <p className="text-sm text-emerald-300">Mutarea e gata. Botul GEOD lucrează pe Solana.</p>}
        </div>
    );
}
