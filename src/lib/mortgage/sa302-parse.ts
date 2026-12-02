/**
 * Best-effort figure extraction from the plain text of an HMRC SA302
 * ("Tax calculation") or "Tax year overview" PDF. Pure string → object so it
 * stays easy to test; the PDF → text step lives in ./pdf-text.ts.
 *
 * HMRC's own downloads and accountant-software SA302s word things slightly
 * differently, so every field tries several labels and takes the first £
 * amount that follows the label. Anything not found is null — the UI always
 * shows the extracted figures for the user to confirm or fix by hand, so a
 * miss here is an inconvenience, never a silently wrong number.
 */

export type MortgageDocType = "SA302" | "TAX_YEAR_OVERVIEW" | "TAX_RETURN" | "MANUAL";

export interface Sa302Extract {
    docType: MortgageDocType;
    taxYear: string | null; // "2024-25"
    selfEmploymentProfit: number | null;
    employmentIncome: number | null;
    totalIncome: number | null;
    taxDue: number | null;
}

const AMOUNT = String.raw`£?\s*(-?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|-?\d+(?:\.\d{1,2})?)`;

function normalise(text: string): string {
    return text
        .replace(/ /g, " ")
        .replace(/[–—]/g, "-")
        .replace(/[ \t]+/g, " ");
}

function toNumber(raw: string): number | null {
    const n = Number(raw.replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
}

/** First amount appearing within `window` characters after any of the labels. */
function amountAfter(text: string, labels: RegExp[], window = 120): number | null {
    for (const label of labels) {
        const re = new RegExp(label.source + String.raw`[^£\d-]{0,${window}}?` + AMOUNT, "i");
        const m = text.match(re);
        if (m) {
            const n = toNumber(m[m.length - 1]);
            if (n !== null) return n;
        }
    }
    return null;
}

function shortYear(start: number): string {
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function detectTaxYear(text: string): string | null {
    const t = normalise(text);

    // "6 April 2023 to 5 April 2024"
    let m = t.match(/6\s*April\s*(20\d{2})\s*(?:to|-)\s*5\s*April\s*(20\d{2})/i);
    if (m && Number(m[2]) === Number(m[1]) + 1) return shortYear(Number(m[1]));

    // "Tax year 2023 to 2024", "tax year 2023-24", "2023/24"
    m = t.match(/(?:tax\s*year|year)\D{0,20}(20\d{2})\s*(?:to|-|\/)\s*(20\d{2}|\d{2})\b/i);
    if (m) {
        const start = Number(m[1]);
        const endRaw = m[2];
        const end = endRaw.length === 2 ? Math.floor(start / 100) * 100 + Number(endRaw) : Number(endRaw);
        if (end === start + 1) return shortYear(start);
    }

    // "year ended 5 April 2024"
    m = t.match(/year\s*end(?:ed|ing)\s*5\s*April\s*(20\d{2})/i);
    if (m) return shortYear(Number(m[1]) - 1);

    // Last resort: any "2023 to 2024" / "2023-24" pair anywhere.
    m = t.match(/\b(20\d{2})\s*(?:to|-|\/)\s*(20\d{2}|\d{2})\b/);
    if (m) {
        const start = Number(m[1]);
        const end = m[2].length === 2 ? Math.floor(start / 100) * 100 + Number(m[2]) : Number(m[2]);
        if (end === start + 1) return shortYear(start);
    }
    return null;
}

export function detectDocType(text: string): MortgageDocType {
    if (/tax\s*year\s*overview/i.test(text)) return "TAX_YEAR_OVERVIEW";
    if (/SA302|tax\s*calculation/i.test(text)) return "SA302";
    if (/SA100|tax\s*return/i.test(text)) return "TAX_RETURN";
    return "SA302";
}

export function parseSa302Text(rawText: string): Sa302Extract {
    const text = normalise(rawText);

    const selfEmploymentProfit = amountAfter(text, [
        /Profit\s*from\s*self[\s-]*employment/,
        /Total\s*from\s*self[\s-]*employment/,
        /Self[\s-]*employment\s*(?:profit|income)/,
        /Self[\s-]*employment/,
    ]);

    const employmentIncome = amountAfter(text, [
        /Pay\s*from\s*all\s*employments/,
        /Total\s*from\s*employment/,
        /Employment\s*income/,
    ]);

    const totalIncome = amountAfter(text, [
        /Total\s*income\s*received/,
        /Total\s*income(?!\s*on\s*which)/,
    ]);

    const taxDue = amountAfter(text, [
        /Total\s*Income\s*Tax\s*(?:,|and)?\s*(?:Class\s*4\s*)?(?:NIC|National\s*Insurance)[^£]{0,60}?due/,
        /Total\s*tax\s*,?\s*(?:Class\s*4\s*NIC)?[^£]{0,40}?due/,
        /Total\s*tax\s*due/,
        /Income\s*Tax\s*due/,
    ]);

    return {
        docType: detectDocType(text),
        taxYear: detectTaxYear(text),
        selfEmploymentProfit,
        employmentIncome,
        totalIncome,
        taxDue,
    };
}
