"use client";

import React from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/core";
import type { ApiUsageReport, CountedUsage } from "@/lib/api-usage-report";

const COLORS = ["#0ea5e9", "#c026d3", "#22c55e", "#f59e0b", "#8b5cf6", "#ef4444", "#14b8a6", "#e5e7eb"];
const nf = new Intl.NumberFormat("ro-RO");
const compact = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const shortDay = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
            <div className="text-[11px] uppercase tracking-wider text-faint">{label}</div>
            <div className="mt-0.5 font-mono text-lg text-foreground">{value}</div>
            {hint && <div className="text-[11px] text-muted">{hint}</div>}
        </div>
    );
}

function Quota({ used, limit, unit, pace }: { used: number; limit: number; unit: string; pace?: number }) {
    const pct = limit > 0 ? (used / limit) * 100 : 0;
    const pacePct = pace !== undefined && limit > 0 ? (pace / limit) * 100 : null;
    const tone = (p: number) => (p >= 90 ? "text-red-400" : p >= 60 ? "text-amber-300" : "text-emerald-300");
    return (
        <div>
            <div className="flex items-baseline justify-between gap-3">
                <span className="font-mono text-2xl text-foreground">
                    {compact(used)} <span className="text-base text-muted">/ {compact(limit)} {unit}</span>
                </span>
                <span className={`font-mono text-sm ${tone(pct)}`}>{pct < 0.1 && used > 0 ? "<0.1" : pct.toFixed(1)}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                <div className={`h-full rounded-full ${pct >= 90 ? "bg-red-500" : pct >= 60 ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${Math.min(100, Math.max(pct, used > 0 ? 0.5 : 0))}%` }} />
            </div>
            {pacePct !== null && pace !== undefined && (
                <div className="mt-1.5 text-xs text-muted">
                    În ritmul ultimelor zile: ~{compact(pace)} {unit} pe lună, adică <span className={tone(pacePct)}>{pacePct.toFixed(pacePct < 10 ? 1 : 0)}% din plafon</span>.
                </div>
            )}
        </div>
    );
}

function DailyBars({ data, series }: { data: Record<string, string | number>[]; series: string[] }) {
    return (
        <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="rgba(255,255,255,0.3)" minTickGap={14} />
                    <YAxis tick={{ fontSize: 10 }} stroke="rgba(255,255,255,0.3)" width={40} tickFormatter={(v) => compact(Number(v))} allowDecimals={false} />
                    <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} contentStyle={{ background: "#111", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }} formatter={(v) => nf.format(Number(v))} />
                    {series.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
                    {series.map((s, i) => (
                        <Bar key={s} dataKey={s} stackId="a" fill={COLORS[i % COLORS.length]} radius={i === series.length - 1 ? [3, 3, 0, 0] : undefined} />
                    ))}
                </BarChart>
            </ResponsiveContainer>
        </div>
    );
}

const countedRows = (u: CountedUsage) => u.days.map((d) => ({ label: shortDay(d.day), ...Object.fromEntries(u.series.map((s) => [s, d.parts[s] ?? 0])) }));

function CountedNote({ u }: { u: CountedUsage }) {
    return (
        <p className="text-[11px] text-muted">
            {u.countedSince ? `Numărat de platformă începând cu ${u.countedSince}; zilele dinainte apar goale.` : "Platforma încă nu a numărat nicio cerere — primele apar la următoarea rulare a boților sau la următoarea pagină deschisă."}
            {(u.limited30 > 0 || u.errors30 > 0) && ` În ultimele 30 de zile: ${u.limited30} cereri refuzate pentru limită (429), ${u.errors30} alte erori.`}
        </p>
    );
}

export function ApiUsageClient({ report }: { report: ApiUsageReport }) {
    const { oneinch, jupiter, jupiterErrors, alchemy, neon, cloudflare } = report;
    const chains = Object.entries(oneinch.byChain).sort((a, b) => b[1] - a[1]);
    return (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="font-display mb-1 text-3xl font-medium tracking-tight text-foreground">Consum API</h1>
                    <p className="text-sm text-muted">Câte cereri trimite platforma către serviciile externe, pe zile (UTC), față de plafonul planului gratuit.</p>
                </div>
                <a href="/admin" className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-muted transition-colors hover:bg-white/[0.08] hover:text-foreground">
                    ← Admin
                </a>
            </div>

            <Card>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-foreground">1inch</h2>
                    <span className="text-xs text-muted">
                        Ciclul planului: {oneinch.cycleStart} → {oneinch.cycleEnd}
                    </span>
                </div>
                <Quota used={oneinch.cycleTotal} limit={oneinch.limit} unit="cereri" pace={oneinch.monthlyPace} />
                <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Azi" value={nf.format(oneinch.today)} />
                    <Stat label="Ultimele 7 zile" value={nf.format(oneinch.last7)} />
                    <Stat label="Ultimele 30 de zile" value={nf.format(oneinch.last30)} />
                    <Stat label="Pe rețele (ciclu)" value={chains.length ? chains.map(([n, c]) => `${n} ${compact(c)}`).join(" · ") : "—"} />
                </div>
                <DailyBars data={countedRows(oneinch)} series={oneinch.series} />
                <div className="mt-3">
                    <CountedNote u={oneinch} />
                    {oneinch.countedSince && oneinch.countedSince > oneinch.cycleStart && (
                        <p className="text-[11px] text-muted">Totalul ciclului curent include doar cererile de după {oneinch.countedSince}; cifra completă a ciclului e în portalul 1inch.</p>
                    )}
                </div>
            </Card>

            <Card>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-foreground">Alchemy</h2>
                    <span className="text-xs text-muted">Unități de calcul (CU), luna calendaristică curentă · cifra oficială Alchemy</span>
                </div>
                {!alchemy.configured ? (
                    <p className="text-sm text-muted">
                        Lipsește <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">ALCHEMY_ACCESS_KEY</code> în Vercel. E o cheie de acces creată în contul Alchemy (nu cheia aplicației, cea care începe cu
                        <code className="mx-1 rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">alch_</code>), cu drept de citire a consumului.
                    </p>
                ) : alchemy.error && alchemy.days.length === 0 ? (
                    <p className="text-sm text-red-300">Nu am putut citi consumul: {alchemy.error}</p>
                ) : (
                    <>
                        {alchemy.error && <p className="mb-3 text-xs text-amber-300">Ultima citire de la Alchemy a eșuat ({alchemy.error}); mai jos sunt zilele deja salvate.</p>}
                        <Quota used={alchemy.monthTotal} limit={alchemy.limit} unit="CU" pace={alchemy.monthlyPace || undefined} />
                        <div className="mt-4">
                            <DailyBars data={alchemy.days.map((d) => ({ label: shortDay(d.day), CU: d.cu }))} series={["CU"]} />
                        </div>
                        {alchemy.recordedSince && alchemy.recordedSince > alchemy.monthStart && (
                            <p className="mt-3 text-[11px] text-muted">
                                Pe planul gratuit Alchemy dă doar ultimele zile, așa că platforma le salvează zilnic începând cu {alchemy.recordedSince}. Totalul lunii curente include doar zilele de după această dată; cifra
                                completă a lunii e în contul Alchemy.
                            </p>
                        )}
                    </>
                )}
            </Card>

            <Card>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-foreground">Cloudflare Worker ({cloudflare.worker})</h2>
                    <span className="text-xs text-muted">Invocări pe zi (UTC) · plafon gratuit {nf.format(cloudflare.dailyLimit)} pe zi</span>
                </div>
                {!cloudflare.configured ? (
                    <p className="text-sm text-muted">
                        Lipsește <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">CLOUDFLARE_API_TOKEN</code> în Vercel. În Cloudflare: My Profile → API Tokens → Create Token → Custom, cu permisiunea{" "}
                        <em>Account → Account Analytics → Read</em>, doar pe contul tău. Contul și Worker-ul sunt citite după <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">CLOUDFLARE_ACCOUNT_ID</code> și{" "}
                        <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">CLOUDFLARE_WORKER_NAME</code> (implicit contul tău și ladder-trigger).
                    </p>
                ) : cloudflare.error ? (
                    <p className="text-sm text-red-300">Nu am putut citi consumul: {cloudflare.error}</p>
                ) : (
                    <>
                        <Quota used={cloudflare.today} limit={cloudflare.dailyLimit} unit="invocări azi" />
                        <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <Stat label="Azi" value={nf.format(cloudflare.today)} hint="se adună minut cu minut (max 1.440/zi)" />
                            <Stat label="Ultimele 7 zile" value={nf.format(cloudflare.last7)} />
                            <Stat label="Ultimele 30 de zile" value={nf.format(cloudflare.last30)} />
                            <Stat label="Erori · 30 zile" value={nf.format(cloudflare.errors30)} />
                        </div>
                        <DailyBars data={cloudflare.days.map((d) => ({ label: shortDay(d.day), Invocări: d.requests }))} series={["Invocări"]} />
                    </>
                )}
            </Card>

            <Card>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-foreground">Neon (baza de date)</h2>
                    <span className="text-xs text-muted">Ore de compute (CU-ore){neon.periodStart ? ` · perioada începută pe ${neon.periodStart}` : ""} · plafon gratuit {neon.limitCuHours} CU-ore/lună</span>
                </div>
                {!neon.configured ? (
                    <p className="text-sm text-muted">
                        Lipsește <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">NEON_API_KEY</code> în Vercel. Creează o cheie în Neon (Account settings → API keys) și adaug-o ca variabilă de mediu. Proiectul e citit după{" "}
                        <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-xs">NEON_PROJECT_ID</code> (implicit steep-river-75618245).
                    </p>
                ) : neon.error && neon.days.length === 0 && neon.periodCuHours === 0 ? (
                    <p className="text-sm text-red-300">Nu am putut citi consumul: {neon.error}</p>
                ) : (
                    <>
                        {neon.error && <p className="mb-3 text-xs text-amber-300">Ultima citire de la Neon a eșuat ({neon.error}); mai jos sunt zilele deja salvate.</p>}
                        <Quota used={Math.round(neon.periodCuHours * 10) / 10} limit={neon.limitCuHours} unit="CU-ore" pace={neon.monthlyPace ? Math.round(neon.monthlyPace) : undefined} />
                        <div className="my-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                            <Stat label="Ore active azi" value={neon.activeHoursToday === null ? "—" : `${neon.activeHoursToday.toFixed(1)} h`} hint="din 24 — aproape 24 = baza nu mai adoarme" />
                            <Stat label="Media ultimelor zile" value={neon.days.length ? `${(neon.days.slice(-7).reduce((a, d) => a + d.hours, 0) / Math.min(7, neon.days.length)).toFixed(1)} h/zi` : "—"} />
                            <Stat label="Folosit în perioadă" value={`${neon.periodCuHours.toFixed(1)} CU-ore`} />
                        </div>
                        {neon.days.length > 0 && <DailyBars data={neon.days.map((d) => ({ label: shortDay(d.day), "Ore active": Math.round(d.hours * 10) / 10 }))} series={["Ore active"]} />}
                        {neon.recordedSince && <p className="mt-3 text-[11px] text-muted">Citirile se salvează zilnic începând cu {neon.recordedSince}; graficul apare după a doua zi de citiri.</p>}
                    </>
                )}
            </Card>

            <Card>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-foreground">Jupiter</h2>
                    <span className="text-xs text-muted">Fără plafon lunar · limită de 60 de cereri pe minut</span>
                </div>
                <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Stat label="Azi" value={nf.format(jupiter.today)} />
                    <Stat label="Ultimele 7 zile" value={nf.format(jupiter.last7)} />
                    <Stat label="Ultimele 30 de zile" value={nf.format(jupiter.last30)} />
                    <Stat label="Refuzate (429) · 30 zile" value={nf.format(jupiter.limited30)} hint={jupiter.limited30 > 0 ? "limita pe minut a fost atinsă" : undefined} />
                </div>
                <DailyBars data={countedRows(jupiter)} series={jupiter.series} />
                <div className="mt-3">
                    <CountedNote u={jupiter} />
                </div>
                <h3 className="mb-2 mt-5 text-sm font-medium text-foreground">Ultimele cereri refuzate sau eșuate (ora UTC)</h3>
                {jupiterErrors.length === 0 ? (
                    <p className="text-xs text-muted">Nimic înregistrat încă. Mesajele se salvează de acum înainte și se păstrează 14 zile.</p>
                ) : (
                    <div className="max-h-80 overflow-auto rounded-lg border border-white/10">
                        <table className="w-full text-left text-xs">
                            <thead className="sticky top-0 bg-[#111] text-muted">
                                <tr>
                                    {["Când", "Cine", "Cerere", "Cod", "Mesaj"].map((h) => (
                                        <th key={h} className="px-3 py-2 font-medium">{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {jupiterErrors.map((e) => (
                                    <tr key={e.id} className="border-t border-white/5 align-top">
                                        <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{e.at.slice(8, 10)}.{e.at.slice(5, 7)} {e.at.slice(11, 19)}</td>
                                        <td className="whitespace-nowrap px-3 py-1.5 text-foreground">{e.source ?? "—"}</td>
                                        <td className="px-3 py-1.5 font-mono text-muted">{e.endpoint}</td>
                                        <td className={`px-3 py-1.5 font-mono ${e.status === 429 ? "text-amber-300" : "text-red-300"}`}>{e.status ?? "rețea"}</td>
                                        <td className="break-all px-3 py-1.5 text-muted">{e.message}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>
        </div>
    );
}
