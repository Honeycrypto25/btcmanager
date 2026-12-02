/**
 * Indicative UK mortgage affordability for self-employed (sole trader)
 * applicants, from SA302 figures. Pure functions, no I/O.
 *
 * This deliberately produces a RANGE rather than one number: lenders differ
 * in which year(s) they read (latest, 2-year average, lower of the two) and
 * in the income multiple they offer (most ~4–4.5x, some 5–5.5x). The real
 * offer also depends on credit file, outgoings and each lender's stress
 * test, which this cannot model — the UI says so.
 */

export interface IncomeRecordInput {
    person: string;
    taxYear: string; // "2024-25"
    selfEmploymentProfit: number | null;
    employmentIncome: number | null;
}

export interface AffordabilitySettings {
    monthlyCommitments: number;
    dependants: number;
    deposit: number;
    termYears: number;
    interestRate: number; // % p.a.
}

export type MethodKey = "latest" | "avg2" | "avg3" | "prudent";

export const METHOD_LABELS: Record<MethodKey, string> = {
    latest: "Ultimul an",
    avg2: "Media pe 2 ani",
    avg3: "Media pe 3 ani",
    prudent: "Prudent (minim dintre ultimul an și media pe 2 ani)",
};

export const MULTIPLES = [4, 4.5, 5, 5.5] as const;

export interface PersonIncome {
    person: string;
    years: { taxYear: string; income: number }[]; // most recent first
    methods: Record<MethodKey, number | null>;
    warnings: string[];
}

export interface ScenarioCell {
    multiple: number;
    loan: number;
    propertyPrice: number;
    ltv: number | null; // %
    monthlyPayment: number;
}

export interface ScenarioRow {
    method: MethodKey;
    householdIncome: number;
    adjustedIncome: number; // after annualised commitments
    cells: ScenarioCell[];
}

export interface AffordabilityResult {
    persons: PersonIncome[];
    rows: ScenarioRow[];
    headline: { method: MethodKey; low: ScenarioCell; high: ScenarioCell } | null;
    warnings: string[];
}

function round(n: number, step = 1): number {
    return Math.round(n / step) * step;
}

export function monthlyRepayment(principal: number, annualRatePct: number, termYears: number): number {
    const n = termYears * 12;
    if (principal <= 0 || n <= 0) return 0;
    const r = annualRatePct / 100 / 12;
    if (r === 0) return principal / n;
    return (principal * r) / (1 - Math.pow(1 + r, -n));
}

function recordIncome(r: IncomeRecordInput): number {
    return (r.selfEmploymentProfit ?? 0) + (r.employmentIncome ?? 0);
}

export function personIncome(person: string, records: IncomeRecordInput[]): PersonIncome {
    // One figure per tax year — if a year has both an SA302 and an overview,
    // the SA302 row is listed first by the caller; take the highest-information
    // row (non-null profit) per year.
    const byYear = new Map<string, number>();
    for (const r of records) {
        if (r.selfEmploymentProfit === null && r.employmentIncome === null) continue;
        if (!byYear.has(r.taxYear)) byYear.set(r.taxYear, recordIncome(r));
    }
    const years = [...byYear.entries()]
        .map(([taxYear, income]) => ({ taxYear, income }))
        .sort((a, b) => b.taxYear.localeCompare(a.taxYear));

    const warnings: string[] = [];
    const y = years.map((x) => x.income);
    const latest = y[0] ?? null;
    const avg2 = y.length >= 2 ? (y[0] + y[1]) / 2 : null;
    const avg3 = y.length >= 3 ? (y[0] + y[1] + y[2]) / 3 : null;
    const prudent = latest === null ? null : avg2 === null ? latest : Math.min(latest, avg2);

    if (years.length === 1) warnings.push(`${person}: un singur an — multe bănci cer minimum 2 ani de SA302.`);
    if (y.length >= 2 && y[1] > 0 && y[0] < y[1] * 0.9) {
        warnings.push(`${person}: venitul a scăzut cu ${Math.round((1 - y[0] / y[1]) * 100)}% față de anul anterior — majoritatea băncilor vor folosi anul mai mic.`);
    }
    if (y.some((v) => v <= 0)) warnings.push(`${person}: un an cu profit zero sau pierdere — băncile pot refuza sau cere explicații.`);

    // Gaps: years should be consecutive.
    for (let i = 0; i + 1 < years.length; i++) {
        const a = Number(years[i].taxYear.slice(0, 4));
        const b = Number(years[i + 1].taxYear.slice(0, 4));
        if (a - b !== 1) {
            warnings.push(`${person}: lipsește un an între ${years[i + 1].taxYear} și ${years[i].taxYear}.`);
            break;
        }
    }

    return { person, years, methods: { latest, avg2, avg3, prudent }, warnings };
}

export function computeAffordability(records: IncomeRecordInput[], settings: AffordabilitySettings): AffordabilityResult {
    const people = [...new Set(records.map((r) => r.person))].sort();
    const persons = people.map((p) => personIncome(p, records.filter((r) => r.person === p)));
    const warnings = persons.flatMap((p) => p.warnings);

    const annualCommitments = Math.max(0, settings.monthlyCommitments) * 12;
    const methods: MethodKey[] = ["latest", "avg2", "avg3", "prudent"];

    const rows: ScenarioRow[] = [];
    for (const method of methods) {
        // A method is shown only if every person has a figure for it; for
        // avg3 that means everyone has 3 years.
        const values = persons.map((p) => p.methods[method]);
        if (values.length === 0 || values.some((v) => v === null)) continue;
        const householdIncome = (values as number[]).reduce((s, v) => s + v, 0);
        const adjustedIncome = Math.max(0, householdIncome - annualCommitments);

        const cells = MULTIPLES.map((multiple) => {
            const loan = round(adjustedIncome * multiple, 1000);
            const propertyPrice = loan + Math.max(0, settings.deposit);
            return {
                multiple,
                loan,
                propertyPrice,
                ltv: propertyPrice > 0 ? (loan / propertyPrice) * 100 : null,
                monthlyPayment: monthlyRepayment(loan, settings.interestRate, settings.termYears),
            };
        });
        rows.push({ method, householdIncome, adjustedIncome, cells });
    }

    const prudentRow = rows.find((r) => r.method === "prudent");
    const headline = prudentRow
        ? { method: "prudent" as const, low: prudentRow.cells[0], high: prudentRow.cells[1] } // 4x – 4.5x
        : null;

    if (settings.dependants >= 2) {
        warnings.push("Cu mai mulți copii în întreținere, unele bănci reduc suma maximă — tratează capătul de jos al intervalului ca mai realist.");
    }

    return { persons, rows, headline, warnings };
}
