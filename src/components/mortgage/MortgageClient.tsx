"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Card, Button, cn } from "@/components/ui/core";
import { Home, Upload, Trash2, Pencil, Check, X, FileText, AlertTriangle, Plus, ExternalLink } from "lucide-react";
import {
    listMortgageRecords,
    saveMortgageSettings,
    updateMortgageRecord,
    deleteMortgageRecord,
    createManualMortgageRecord,
    type MortgageRecordRow,
    type MortgageSettingsRow,
    type MortgageRecordInput,
} from "@/app/actions/mortgage";
import { computeAffordability, METHOD_LABELS, MULTIPLES } from "@/lib/mortgage/affordability";
import { HousePriceChart } from "./HousePriceChart";
import { IncomeChart } from "./IncomeChart";

const inputClass = "w-full bg-white/[0.04] border border-border rounded-xl p-2.5 text-foreground text-sm focus:outline-none focus:border-primary transition-colors";
const DEFAULT_PERSONS = ["Sergiu", "Soția"];

const gbp = (n: number | null | undefined) =>
    n === null || n === undefined ? "—" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 }).format(n);

const DOC_LABELS: Record<string, string> = {
    SA302: "SA302",
    TAX_YEAR_OVERVIEW: "Tax Year Overview",
    TAX_RETURN: "Tax return",
    MANUAL: "Manual",
};

function parseAmount(v: string): number | null {
    const t = v.replace(/[£,\s]/g, "");
    if (t === "") return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
}

type EditState = { person: string; taxYear: string; profit: string; employment: string; total: string; tax: string };

function toEdit(r?: MortgageRecordRow, person = ""): EditState {
    return {
        person: r?.person ?? person,
        taxYear: r && r.taxYear !== "necunoscut" ? r.taxYear : "",
        profit: r?.selfEmploymentProfit?.toString() ?? "",
        employment: r?.employmentIncome?.toString() ?? "",
        total: r?.totalIncome?.toString() ?? "",
        tax: r?.taxDue?.toString() ?? "",
    };
}

function fromEdit(e: EditState): MortgageRecordInput {
    return {
        person: e.person,
        taxYear: e.taxYear,
        selfEmploymentProfit: parseAmount(e.profit),
        employmentIncome: parseAmount(e.employment),
        totalIncome: parseAmount(e.total),
        taxDue: parseAmount(e.tax),
    };
}

export function MortgageClient({
    initialRecords,
    initialSettings,
    r2Configured,
}: {
    initialRecords: MortgageRecordRow[];
    initialSettings: MortgageSettingsRow;
    r2Configured: boolean;
}) {
    const [records, setRecords] = useState(initialRecords);
    const [settings, setSettings] = useState(initialSettings);
    const [settingsDirty, setSettingsDirty] = useState(false);
    const [uploadPerson, setUploadPerson] = useState(DEFAULT_PERSONS[0]);
    const [keepFile, setKeepFile] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [edit, setEdit] = useState<EditState>(toEdit());
    const [isPending, startTransition] = useTransition();
    const fileRef = useRef<HTMLInputElement>(null);

    const [includeEstimates, setIncludeEstimates] = useState(true);

    // Target house value — only used to show the loan as a % of the property, so it lives in this browser
    // (localStorage), not in the database.
    const [housePrice, setHousePrice] = useState("");
    useEffect(() => {
        let saved = "";
        try {
            saved = localStorage.getItem("mortgage-house-price") ?? "";
        } catch {
            /* storage unavailable */
        }
        if (saved) void Promise.resolve().then(() => setHousePrice(saved));
    }, []);
    function changeHousePrice(v: string) {
        setHousePrice(v);
        try {
            localStorage.setItem("mortgage-house-price", v);
        } catch {
            /* storage unavailable */
        }
    }
    const house = Number(housePrice) > 0 ? Number(housePrice) : 0;
    const pctOfHouse = (loan: number) => (house > 0 ? Math.round((loan / house) * 1000) / 10 : null);

    const persons = useMemo(() => [...new Set([...DEFAULT_PERSONS, ...records.map((r) => r.person)])], [records]);
    const mainRecords = useMemo(() => records.filter((r) => r.docType !== "ESTIMATE"), [records]);
    const estimateRecords = useMemo(() => records.filter((r) => r.docType === "ESTIMATE"), [records]);

    // Only rows with a real tax year count towards the calculation. Estimates (tax years not filed yet) are
    // included only while the toggle is on; `filedResult` is always the figures from real documents alone.
    const toInput = (rows: MortgageRecordRow[]) =>
        rows
            .filter((r) => r.taxYear !== "necunoscut")
            .map((r) => ({ person: r.person, taxYear: r.taxYear, selfEmploymentProfit: r.selfEmploymentProfit, employmentIncome: r.employmentIncome }));
    const filedResult = useMemo(() => computeAffordability(toInput(mainRecords), settings), [mainRecords, settings]);
    const withEstimates = includeEstimates && estimateRecords.length > 0;
    const result = useMemo(
        // Real documents go first, so if a year has both, the filed figures win over the estimate.
        () => (withEstimates ? computeAffordability(toInput([...mainRecords, ...estimateRecords]), settings) : filedResult),
        [mainRecords, estimateRecords, settings, withEstimates, filedResult]
    );

    async function refresh() {
        setRecords(await listMortgageRecords());
    }

    async function handleFiles(files: FileList | null) {
        if (!files || files.length === 0) return;
        setUploading(true);
        setMessage(null);
        const notes: string[] = [];
        try {
            for (const file of Array.from(files)) {
                const fd = new FormData();
                fd.append("file", file);
                fd.append("person", uploadPerson);
                fd.append("keepFile", keepFile ? "true" : "false");
                const res = await fetch("/api/mortgage/documents", { method: "POST", body: fd });
                const json = await res.json();
                if (!res.ok) throw new Error(`${file.name}: ${json.error || "eroare"}`);
                notes.push(json.parsed ? `${file.name}: cifre extrase — verifică-le` : `${file.name}: nu am putut citi cifrele, completează-le manual`);
            }
            await refresh();
            setMessage({ kind: "ok", text: notes.join(" · ") });
        } catch (e: any) {
            await refresh();
            setMessage({ kind: "err", text: e.message || "Încărcarea a eșuat." });
        } finally {
            setUploading(false);
            if (fileRef.current) fileRef.current.value = "";
        }
    }

    function startEdit(r: MortgageRecordRow) {
        setEditingId(r.id);
        setEdit(toEdit(r));
    }

    function startNew() {
        setEditingId("new");
        setEdit(toEdit(undefined, uploadPerson));
    }

    function startNewEstimate() {
        setEditingId("new-est");
        setEdit(toEdit(undefined, uploadPerson));
    }

    function saveEdit() {
        const id = editingId;
        if (!id) return;
        startTransition(async () => {
            try {
                if (id === "new") await createManualMortgageRecord(fromEdit(edit));
                else if (id === "new-est") await createManualMortgageRecord({ ...fromEdit(edit), docType: "ESTIMATE" });
                else await updateMortgageRecord(id, fromEdit(edit));
                await refresh();
                setEditingId(null);
                setMessage(null);
            } catch (e: any) {
                setMessage({ kind: "err", text: e.message || "Nu s-a putut salva." });
            }
        });
    }

    function remove(r: MortgageRecordRow) {
        if (!confirm(`Ștergi ${DOC_LABELS[r.docType] ?? r.docType} ${r.taxYear} (${r.person})${r.hasFile ? " și PDF-ul salvat" : ""}?`)) return;
        startTransition(async () => {
            await deleteMortgageRecord(r.id);
            setRecords((prev) => prev.filter((x) => x.id !== r.id));
        });
    }

    async function openFile(id: string) {
        const res = await fetch(`/api/mortgage/documents/${id}/file`);
        const json = await res.json();
        if (json.url) window.open(json.url, "_blank", "noopener,noreferrer");
        else setMessage({ kind: "err", text: json.error || "Nu s-a putut deschide fișierul." });
    }

    function updateSetting<K extends keyof MortgageSettingsRow>(key: K, value: string) {
        setSettings((s) => ({ ...s, [key]: Number(value) || 0 }));
        setSettingsDirty(true);
    }

    function persistSettings() {
        startTransition(async () => {
            setSettings(await saveMortgageSettings(settings));
            setSettingsDirty(false);
        });
    }

    const editRow = (
        <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-end">
            <div className="space-y-1">
                <label className="text-[11px] text-muted">Persoană</label>
                <select value={edit.person} onChange={(e) => setEdit({ ...edit, person: e.target.value })} className={inputClass}>
                    {persons.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
            </div>
            <div className="space-y-1">
                <label className="text-[11px] text-muted">An fiscal</label>
                <input value={edit.taxYear} onChange={(e) => setEdit({ ...edit, taxYear: e.target.value })} placeholder="2024-25" className={inputClass} />
            </div>
            <div className="space-y-1">
                <label className="text-[11px] text-muted">Profit self-employment</label>
                <input inputMode="decimal" value={edit.profit} onChange={(e) => setEdit({ ...edit, profit: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
                <label className="text-[11px] text-muted">Salariu PAYE (dacă e)</label>
                <input inputMode="decimal" value={edit.employment} onChange={(e) => setEdit({ ...edit, employment: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
                <label className="text-[11px] text-muted">Total income received</label>
                <input inputMode="decimal" value={edit.total} onChange={(e) => setEdit({ ...edit, total: e.target.value })} className={inputClass} />
            </div>
            <div className="space-y-1">
                <label className="text-[11px] text-muted">Taxe datorate</label>
                <input inputMode="decimal" value={edit.tax} onChange={(e) => setEdit({ ...edit, tax: e.target.value })} className={inputClass} />
            </div>
            <div className="flex gap-2">
                <Button size="icon" variant="primary" onClick={saveEdit} disabled={isPending} title="Salvează"><Check className="w-4 h-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => setEditingId(null)} title="Anulează"><X className="w-4 h-4" /></Button>
            </div>
        </div>
    );

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="font-display text-3xl font-medium tracking-tight text-foreground mb-1">
                        <span className="gradient-text">Calculator ipotecă</span>
                    </h1>
                    <p className="text-muted text-sm">Estimare orientativă din SA302 — vizibil doar pentru tine.</p>
                </div>
            </div>

            {/* Headline */}
            <Card className="p-5 sm:p-6 border-primary/30">
                {result.headline ? (
                    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                        <div>
                            <p className="text-xs uppercase tracking-wide text-muted mb-1">
                                Interval realist (venit prudent × 4–4,5)
                                {withEstimates && <span className="ml-2 normal-case text-amber-200">· include previziuni nedepuse</span>}
                            </p>
                            <p className="font-display text-3xl sm:text-4xl text-foreground">
                                {gbp(result.headline.low.loan)} – {gbp(result.headline.high.loan)}
                            </p>
                            <p className="text-sm text-muted mt-1">
                                Venit gospodărie luat în calcul: {gbp(result.rows.find((r) => r.method === "prudent")?.adjustedIncome)} / an
                                {settings.deposit > 0 && <> · cu avansul de {gbp(settings.deposit)}: proprietate de {gbp(result.headline.low.propertyPrice)} – {gbp(result.headline.high.propertyPrice)}</>}
                            </p>
                        </div>
                        {house > 0 && (
                            <div className="text-sm text-muted sm:text-right">
                                Casă de {gbp(house)}: împrumutul acoperă
                                <div className="text-foreground text-lg">{pctOfHouse(result.headline.low.loan)}% – {pctOfHouse(result.headline.high.loan)}%</div>
                                <div className="text-xs">avans necesar {gbp(Math.max(0, house - result.headline.high.loan))} – {gbp(Math.max(0, house - result.headline.low.loan))}</div>
                            </div>
                        )}
                        <div className="text-sm text-muted sm:text-right">
                            Rată lunară estimată ({settings.interestRate}%, {settings.termYears} ani):
                            <div className="text-foreground text-lg">{gbp(result.headline.low.monthlyPayment)} – {gbp(result.headline.high.monthlyPayment)}</div>
                        </div>
                    </div>
                ) : (
                    <div className="text-center py-6">
                        <Home className="w-6 h-6 mx-auto mb-2 opacity-40 text-faint" />
                        <p className="text-faint">Urcă SA302-urile (ideal 2–3 ani pentru fiecare) ca să apară estimarea.</p>
                    </div>
                )}
            </Card>

            {result.warnings.length > 0 && (
                <Card className="p-4 border-amber-400/30">
                    <ul className="space-y-1.5 text-sm text-amber-200/90">
                        {result.warnings.map((w) => (
                            <li key={w} className="flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />{w}</li>
                        ))}
                    </ul>
                </Card>
            )}

            {/* Upload */}
            <Card className="p-5 sm:p-6">
                <h2 className="text-lg font-medium text-foreground mb-3">Documente SA302 / Tax Year Overview</h2>
                <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                    <div className="space-y-1 sm:w-48">
                        <label className="text-xs text-muted">Al cui e documentul</label>
                        <select value={uploadPerson} onChange={(e) => setUploadPerson(e.target.value)} className={inputClass}>
                            {persons.map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                    </div>
                    <input ref={fileRef} type="file" accept="application/pdf" multiple className="hidden" onChange={(e) => handleFiles(e.target.files)} />
                    <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={uploading}>
                        <Upload className="w-4 h-4" /> {uploading ? "Se încarcă..." : "Urcă PDF-uri"}
                    </Button>
                    <Button variant="outline" onClick={startNew}><Plus className="w-4 h-4" /> Adaugă manual</Button>
                    <label className={cn("flex items-center gap-2 text-sm text-muted", !r2Configured && "opacity-50")}>
                        <input type="checkbox" checked={keepFile && r2Configured} disabled={!r2Configured} onChange={(e) => setKeepFile(e.target.checked)} />
                        Păstrează PDF-ul (privat, R2)
                    </label>
                </div>
                <p className="text-xs text-faint mt-2">
                    Descarcă din contul HMRC: Self Assessment → „Get your SA302 tax calculation” și „Tax year overview”. Cifrele sunt extrase automat; verifică-le întotdeauna.
                    {!r2Configured && " R2 nu e configurat — se salvează doar cifrele, nu și PDF-ul."}
                </p>
                {message && <p className={cn("text-sm mt-3", message.kind === "ok" ? "text-emerald-300" : "text-red-400")}>{message.text}</p>}

                {editingId === "new" && <div className="mt-4 p-3 rounded-xl border border-primary/30">{editRow}</div>}

                <div className="mt-4 space-y-2">
                    {mainRecords.length === 0 && editingId !== "new" && <p className="text-faint italic text-sm">Niciun document încă.</p>}
                    {mainRecords.map((r) =>
                        editingId === r.id ? (
                            <div key={r.id} className="p-3 rounded-xl border border-primary/30">{editRow}</div>
                        ) : (
                            <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 p-3 rounded-xl border border-border bg-white/[0.02]">
                                <div className="flex items-center gap-2 sm:w-56">
                                    <FileText className="w-4 h-4 text-faint shrink-0" />
                                    <div className="min-w-0">
                                        <div className="text-sm text-foreground">{r.person} · {r.taxYear === "necunoscut" ? <span className="text-red-400">an necunoscut</span> : r.taxYear}</div>
                                        <div className="text-xs text-faint truncate">{DOC_LABELS[r.docType] ?? r.docType}{r.originalFileName ? ` · ${r.originalFileName}` : ""}</div>
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 flex-1 text-sm">
                                    <div><span className="text-faint text-xs block">Profit</span>{gbp(r.selfEmploymentProfit)}</div>
                                    <div><span className="text-faint text-xs block">PAYE</span>{gbp(r.employmentIncome)}</div>
                                    <div><span className="text-faint text-xs block">Total income</span>{gbp(r.totalIncome)}</div>
                                    <div><span className="text-faint text-xs block">Taxe</span>{gbp(r.taxDue)}</div>
                                </div>
                                <div className="flex items-center gap-1">
                                    {!r.confirmed && <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 mr-1">de verificat</span>}
                                    {r.hasFile && <Button size="icon" variant="ghost" onClick={() => openFile(r.id)} title="Deschide PDF"><ExternalLink className="w-4 h-4" /></Button>}
                                    <Button size="icon" variant="ghost" onClick={() => startEdit(r)} title={r.confirmed ? "Editează" : "Verifică / corectează"}><Pencil className="w-4 h-4" /></Button>
                                    <Button size="icon" variant="ghost" onClick={() => remove(r)} title="Șterge"><Trash2 className="w-4 h-4" /></Button>
                                </div>
                            </div>
                        )
                    )}
                </div>
            </Card>

            {/* Estimates for tax years not filed yet */}
            <Card className="p-5 sm:p-6 border-amber-400/20">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
                    <h2 className="text-lg font-medium text-foreground">Previziune — ani fiscali nedepuși încă</h2>
                    <Button variant="outline" onClick={startNewEstimate}><Plus className="w-4 h-4" /> Adaugă previziune</Button>
                </div>
                <p className="text-xs text-faint mb-3">
                    Trece sumele estimate (profit self-employment și salariu PAYE) pentru tine și soție, pe anul fiscal curent sau cel încheiat dar nedepus. Nu sunt documente reale: băncile cer SA302 depuse, deci e doar o idee despre cum ar ieși.
                </p>
                {estimateRecords.length > 0 && (
                    <label className="flex items-center gap-2 text-sm text-muted mb-3">
                        <input type="checkbox" checked={includeEstimates} onChange={(e) => setIncludeEstimates(e.target.checked)} />
                        Include previziunile în calcul
                    </label>
                )}
                {editingId === "new-est" && <div className="mb-3 p-3 rounded-xl border border-primary/30">{editRow}</div>}
                <div className="space-y-2">
                    {estimateRecords.length === 0 && editingId !== "new-est" && <p className="text-faint italic text-sm">Nicio previziune încă.</p>}
                    {estimateRecords.map((r) =>
                        editingId === r.id ? (
                            <div key={r.id} className="p-3 rounded-xl border border-primary/30">{editRow}</div>
                        ) : (
                            <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 p-3 rounded-xl border border-border bg-white/[0.02]">
                                <div className="sm:w-56 text-sm text-foreground">
                                    {r.person} · {r.taxYear}
                                    <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200">previziune</span>
                                </div>
                                <div className="grid grid-cols-2 gap-x-4 flex-1 text-sm">
                                    <div><span className="text-faint text-xs block">Profit</span>{gbp(r.selfEmploymentProfit)}</div>
                                    <div><span className="text-faint text-xs block">PAYE</span>{gbp(r.employmentIncome)}</div>
                                </div>
                                <div className="flex items-center gap-1">
                                    <Button size="icon" variant="ghost" onClick={() => startEdit(r)} title="Editează"><Pencil className="w-4 h-4" /></Button>
                                    <Button size="icon" variant="ghost" onClick={() => remove(r)} title="Șterge"><Trash2 className="w-4 h-4" /></Button>
                                </div>
                            </div>
                        )
                    )}
                </div>
                {withEstimates && filedResult.headline && result.headline && (
                    <p className="text-sm text-muted mt-3">
                        Doar cu declarații depuse: {gbp(filedResult.headline.low.loan)} – {gbp(filedResult.headline.high.loan)} · cu previziuni:{" "}
                        <span className="text-foreground">{gbp(result.headline.low.loan)} – {gbp(result.headline.high.loan)}</span>
                    </p>
                )}
            </Card>

            <IncomeChart records={records} />

            {/* Per-person income */}
            {result.persons.length > 0 && (
                <Card className="p-5 sm:p-6">
                    <h2 className="text-lg font-medium text-foreground mb-3">Venit pe persoană</h2>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-faint text-xs">
                                    <th className="py-2 pr-4 font-normal">Persoană</th>
                                    <th className="py-2 pr-4 font-normal">Ani (cel mai recent primul)</th>
                                    <th className="py-2 pr-4 font-normal text-right">Ultimul an</th>
                                    <th className="py-2 pr-4 font-normal text-right">Medie 2 ani</th>
                                    <th className="py-2 pr-4 font-normal text-right">Medie 3 ani</th>
                                    <th className="py-2 font-normal text-right">Prudent</th>
                                </tr>
                            </thead>
                            <tbody>
                                {result.persons.map((p) => (
                                    <tr key={p.person} className="border-t border-border">
                                        <td className="py-2 pr-4 text-foreground">{p.person}</td>
                                        <td className="py-2 pr-4 text-muted">{p.years.map((y) => `${y.taxYear}: ${gbp(y.income)}`).join(" · ")}</td>
                                        <td className="py-2 pr-4 text-right">{gbp(p.methods.latest)}</td>
                                        <td className="py-2 pr-4 text-right">{gbp(p.methods.avg2)}</td>
                                        <td className="py-2 pr-4 text-right">{gbp(p.methods.avg3)}</td>
                                        <td className="py-2 text-right text-foreground">{gbp(p.methods.prudent)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            {/* Settings */}
            <Card className="p-5 sm:p-6">
                <h2 className="text-lg font-medium text-foreground mb-3">Parametri</h2>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Valoare casă țintă (£)</label>
                        <input type="number" value={housePrice} onChange={(e) => changeHousePrice(e.target.value)} placeholder="ex. 350000" className={inputClass} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Angajamente lunare (£)</label>
                        <input type="number" value={settings.monthlyCommitments || ""} onChange={(e) => updateSetting("monthlyCommitments", e.target.value)} placeholder="0" className={inputClass} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Copii în întreținere</label>
                        <input type="number" value={settings.dependants} onChange={(e) => updateSetting("dependants", e.target.value)} className={inputClass} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Avans (£)</label>
                        <input type="number" value={settings.deposit || ""} onChange={(e) => updateSetting("deposit", e.target.value)} placeholder="0" className={inputClass} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Durată (ani)</label>
                        <input type="number" value={settings.termYears} onChange={(e) => updateSetting("termYears", e.target.value)} className={inputClass} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs text-muted">Dobândă (% / an)</label>
                        <input type="number" step="0.01" value={settings.interestRate} onChange={(e) => updateSetting("interestRate", e.target.value)} className={inputClass} />
                    </div>
                </div>
                <p className="text-xs text-faint mt-2">Angajamentele lunare (rate auto, credite, minimul de pe carduri) se scad din venit înainte de aplicarea multiplicatorului — aproximare simplă a calculului băncilor.</p>
                {settingsDirty && (
                    <Button variant="primary" className="mt-3" onClick={persistSettings} disabled={isPending}>
                        {isPending ? "Se salvează..." : "Salvează parametrii"}
                    </Button>
                )}
            </Card>

            <HousePriceChart targetPrice={house} />

            {/* Scenario matrix */}
            {result.rows.length > 0 && (
                <Card className="p-5 sm:p-6">
                    <h2 className="text-lg font-medium text-foreground mb-1">Toate scenariile</h2>
                    <p className="text-xs text-faint mb-3">Majoritatea băncilor: 4–4,5×. Unele merg la 5–5,5× pentru venituri mai mari sau LTV mic. Fiecare bancă citește SA302-urile în felul ei.</p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-faint text-xs">
                                    <th className="py-2 pr-4 font-normal">Metodă</th>
                                    <th className="py-2 pr-4 font-normal text-right">Venit folosit</th>
                                    {MULTIPLES.map((m) => <th key={m} className="py-2 pr-4 font-normal text-right">{String(m).replace(".", ",")}×</th>)}
                                </tr>
                            </thead>
                            <tbody>
                                {result.rows.map((row) => (
                                    <tr key={row.method} className={cn("border-t border-border", row.method === "prudent" && "bg-primary/[0.04]")}>
                                        <td className="py-2 pr-4 text-foreground">{METHOD_LABELS[row.method]}</td>
                                        <td className="py-2 pr-4 text-right text-muted">{gbp(row.adjustedIncome)}</td>
                                        {row.cells.map((c) => (
                                            <td key={c.multiple} className="py-2 pr-4 text-right">
                                                <div className="text-foreground">{gbp(c.loan)}</div>
                                                <div className="text-[11px] text-faint">
                                                    {gbp(c.monthlyPayment)}/lună
                                                    {house > 0 ? ` · ${pctOfHouse(c.loan)}% din casă` : settings.deposit > 0 && c.ltv !== null ? ` · LTV ${Math.round(c.ltv)}%` : ""}
                                                </div>
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            <p className="text-xs text-faint">
                Estimare orientativă, nu ofertă și nu sfat financiar. Suma reală depinde de istoricul de credit, cheltuieli, testul de stres al fiecărei bănci și de criteriile lor pentru self-employed. Pentru cifra finală, un broker poate verifica mai multe bănci deodată.
            </p>
        </div>
    );
}
