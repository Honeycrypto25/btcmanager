"use server";

import { getServerSession } from "next-auth";
import { revalidatePath } from "@/lib/page-cache"; // also expires the page cache
import { authOptions } from "@/lib/auth";
import { requireAdmin } from "@/lib/permissions";
import { db } from "@/lib/db";
import { deleteMortgageDocumentObject } from "@/lib/r2/mortgage";
import { HPI_REGIONS } from "@/lib/mortgage/hpi-regions";

/**
 * Mortgage affordability module (/mortgage). Admin-only for reads AND
 * writes — unlike other modules, a viewer can't even list these rows,
 * since SA302s are full personal income records.
 */
async function requireAdminUserId(): Promise<string> {
    await requireAdmin();
    const session = await getServerSession(authOptions);
    const userId = (session?.user as any)?.id as string | undefined;
    if (!userId) throw new Error("Unauthorized");
    return userId;
}

export interface MortgageRecordRow {
    id: string;
    person: string;
    taxYear: string;
    docType: string;
    selfEmploymentProfit: number | null;
    employmentIncome: number | null;
    totalIncome: number | null;
    taxDue: number | null;
    hasFile: boolean;
    originalFileName: string | null;
    autoParsed: boolean;
    confirmed: boolean;
    notes: string | null;
    createdAt: string;
}

export interface MortgageSettingsRow {
    monthlyCommitments: number;
    dependants: number;
    deposit: number;
    termYears: number;
    interestRate: number;
}

const num = (d: any): number | null => (d === null || d === undefined ? null : Number(d));

function toRow(r: any): MortgageRecordRow {
    return {
        id: r.id,
        person: r.person,
        taxYear: r.taxYear,
        docType: r.docType,
        selfEmploymentProfit: num(r.selfEmploymentProfit),
        employmentIncome: num(r.employmentIncome),
        totalIncome: num(r.totalIncome),
        taxDue: num(r.taxDue),
        hasFile: !!r.objectKey,
        originalFileName: r.originalFileName,
        autoParsed: r.autoParsed,
        confirmed: r.confirmed,
        notes: r.notes,
        createdAt: r.createdAt.toISOString(),
    };
}

export interface HpiPoint {
    month: string; // "2026-09"
    averagePrice: number;
}

/**
 * Monthly average sold price from the official UK House Price Index (HM Land Registry open data, no key needed).
 * Last 6 years, newest data is provisional. Cached a day. Returns an error string instead of throwing so the
 * page can show a message.
 */
export async function getHousePriceSeries(region: string): Promise<{ points: HpiPoint[]; error: string | null }> {
    await requireAdminUserId();
    if (!HPI_REGIONS.some((r) => r.slug === region)) return { points: [], error: "Regiune necunoscută." };
    try {
        const url = `https://landregistry.data.gov.uk/data/ukhpi/region/${region}.json?_pageSize=72&_sort=-refMonth`;
        const res = await fetch(url, { next: { revalidate: 86400 } });
        if (!res.ok) return { points: [], error: `Land Registry a răspuns ${res.status}.` };
        const raw = await res.text();
        const json = JSON.parse(raw) as { result?: { items?: Record<string, unknown>[]; primaryTopic?: Record<string, unknown> } };
        // The Linked Data API wraps typed literals as { _value, _datatype } — unwrap those.
        const val = (v: unknown): unknown => (v && typeof v === "object" && "_value" in v ? (v as { _value: unknown })._value : v);
        // The list view returns each month as a plain URI string ("…/region/eastbourne/month/2026-09"); wrap those.
        const rawItems: unknown[] = json.result?.items ?? (json.result?.primaryTopic ? [json.result.primaryTopic] : []);
        const items: Record<string, unknown>[] = rawItems.map((it) => (typeof it === "string" ? { _about: it } : (it as Record<string, unknown>)));

        // Property names can carry a prefix ("ukhpi:averagePrice"), so match on the suffix.
        const pick = (obj: Record<string, unknown>, suffix: string): unknown => {
            const k = Object.keys(obj).find((key) => key.toLowerCase().endsWith(suffix.toLowerCase()));
            return k ? val(obj[k]) : undefined;
        };
        const toPoint = (it: Record<string, unknown>): HpiPoint | null => {
            const aboutMonth = String(it._about ?? "").match(/month\/(\d{4}-\d{2})/)?.[1];
            const month = String(pick(it, "refMonth") ?? aboutMonth ?? "").slice(0, 7);
            const averagePrice = Number(pick(it, "averagePrice"));
            return /^\d{4}-\d{2}$/.test(month) && Number.isFinite(averagePrice) && averagePrice > 0 ? { month, averagePrice } : null;
        };

        let points = items.map(toPoint).filter((p): p is HpiPoint => p !== null);

        if (points.length === 0) {
            // The list view may only carry links to each month, not the figures: fetch every month's own record.
            const months = [...new Set(items.map((it) => String(it._about ?? "").match(/month\/(\d{4}-\d{2})/)?.[1]).filter((m): m is string => !!m))];
            if (months.length > 0) {
                const fetchMonth = async (m: string): Promise<HpiPoint | null> => {
                    // One retry: the API drops some requests when many arrive at once.
                    for (let attempt = 0; attempt < 2; attempt++) {
                        try {
                            const r = await fetch(`https://landregistry.data.gov.uk/data/ukhpi/region/${region}/month/${m}.json`, { next: { revalidate: 86400 } });
                            if (r.ok) {
                                const j = (await r.json()) as { result?: { primaryTopic?: Record<string, unknown> } };
                                const topic = j.result?.primaryTopic;
                                const p = topic ? toPoint({ ...topic, _about: `month/${m}` }) : null;
                                if (p) return p;
                            }
                        } catch {
                            /* retry */
                        }
                        await new Promise((resolve) => setTimeout(resolve, 300));
                    }
                    return null;
                };
                // Small batches instead of all 72 at once.
                const fetched: (HpiPoint | null)[] = [];
                for (let i = 0; i < months.length; i += 6) {
                    fetched.push(...(await Promise.all(months.slice(i, i + 6).map(fetchMonth))));
                }
                points = fetched.filter((p): p is HpiPoint => p !== null);
            }
        }

        points.sort((a, b) => a.month.localeCompare(b.month));
        if (points.length === 0) {
            // Surface what the API returned so the parser can be fixed from the message.
            return { points: [], error: `Format neașteptat de la Land Registry (${items.length} înregistrări). Primul element: ${JSON.stringify(items[0] ?? null).slice(0, 400)}` };
        }
        return { points, error: null };
    } catch (e) {
        return { points: [], error: e instanceof Error ? e.message : "Nu am putut încărca prețurile." };
    }
}

export async function listMortgageRecords(): Promise<MortgageRecordRow[]> {
    const userId = await requireAdminUserId();
    const rows = await db.mortgageIncomeRecord.findMany({
        where: { userId },
        orderBy: [{ person: "asc" }, { taxYear: "desc" }, { createdAt: "asc" }],
    });
    return rows.map(toRow);
}

export async function getMortgageSettings(): Promise<MortgageSettingsRow> {
    const userId = await requireAdminUserId();
    const s = await db.mortgageSettings.findUnique({ where: { userId } });
    return {
        monthlyCommitments: s ? Number(s.monthlyCommitments) : 0,
        dependants: s ? s.dependants : 1,
        deposit: s ? Number(s.deposit) : 0,
        termYears: s ? s.termYears : 25,
        interestRate: s ? Number(s.interestRate) : 4.5,
    };
}

export async function saveMortgageSettings(input: MortgageSettingsRow): Promise<MortgageSettingsRow> {
    const userId = await requireAdminUserId();
    const data = {
        monthlyCommitments: Math.max(0, Number(input.monthlyCommitments) || 0),
        dependants: Math.max(0, Math.round(Number(input.dependants) || 0)),
        deposit: Math.max(0, Number(input.deposit) || 0),
        termYears: Math.min(40, Math.max(5, Math.round(Number(input.termYears) || 25))),
        interestRate: Math.min(20, Math.max(0, Number(input.interestRate) || 0)),
    };
    await db.mortgageSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    revalidatePath("/mortgage");
    return data;
}

export interface MortgageRecordInput {
    person: string;
    taxYear: string;
    selfEmploymentProfit: number | null;
    employmentIncome: number | null;
    totalIncome: number | null;
    taxDue: number | null;
    notes?: string | null;
    /** "ESTIMATE" = projected figures for a tax year not filed yet; kept apart from real documents. Default "MANUAL". */
    docType?: "MANUAL" | "ESTIMATE";
}

function cleanTaxYear(v: string): string {
    const m = v.trim().match(/^(20\d{2})\s*[-/]\s*(\d{2})$/);
    if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) {
        throw new Error("Anul fiscal trebuie să fie de forma 2024-25.");
    }
    return `${m[1]}-${m[2]}`;
}

const cleanAmount = (v: number | null) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

export async function createManualMortgageRecord(input: MortgageRecordInput): Promise<MortgageRecordRow> {
    const userId = await requireAdminUserId();
    if (!input.person.trim()) throw new Error("Persoana este obligatorie.");
    const r = await db.mortgageIncomeRecord.create({
        data: {
            userId,
            person: input.person.trim(),
            taxYear: cleanTaxYear(input.taxYear),
            docType: input.docType === "ESTIMATE" ? "ESTIMATE" : "MANUAL",
            selfEmploymentProfit: cleanAmount(input.selfEmploymentProfit),
            employmentIncome: cleanAmount(input.employmentIncome),
            totalIncome: cleanAmount(input.totalIncome),
            taxDue: cleanAmount(input.taxDue),
            notes: input.notes || null,
            confirmed: true,
        },
    });
    revalidatePath("/mortgage");
    return toRow(r);
}

/** Edit = the user has looked at the figures, so it also marks the row confirmed. */
export async function updateMortgageRecord(id: string, input: MortgageRecordInput): Promise<MortgageRecordRow> {
    const userId = await requireAdminUserId();
    const existing = await db.mortgageIncomeRecord.findUnique({ where: { id } });
    if (!existing || existing.userId !== userId) throw new Error("Not found");
    const r = await db.mortgageIncomeRecord.update({
        where: { id },
        data: {
            person: input.person.trim() || existing.person,
            taxYear: cleanTaxYear(input.taxYear),
            selfEmploymentProfit: cleanAmount(input.selfEmploymentProfit),
            employmentIncome: cleanAmount(input.employmentIncome),
            totalIncome: cleanAmount(input.totalIncome),
            taxDue: cleanAmount(input.taxDue),
            notes: input.notes ?? existing.notes,
            confirmed: true,
        },
    });
    revalidatePath("/mortgage");
    return toRow(r);
}

export async function deleteMortgageRecord(id: string): Promise<void> {
    const userId = await requireAdminUserId();
    const existing = await db.mortgageIncomeRecord.findUnique({ where: { id } });
    if (!existing || existing.userId !== userId) throw new Error("Not found");
    if (existing.objectKey) {
        try {
            await deleteMortgageDocumentObject(existing.objectKey);
        } catch (err) {
            console.error("Failed to delete mortgage R2 object", err);
        }
    }
    await db.mortgageIncomeRecord.delete({ where: { id } });
    revalidatePath("/mortgage");
}
