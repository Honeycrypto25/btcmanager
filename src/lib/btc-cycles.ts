/**
 * BTC market cycles: data + pure calculations for /btc/cycle.
 *
 * ---------------------------------------------------------------------------
 * MAINTENANCE NOTE (for whoever updates this later, human or Claude)
 * ---------------------------------------------------------------------------
 * What is AUTOMATIC (see src/lib/btc-cycle-market.ts):
 *   - current ATH, ATH date and price   -> CoinGecko
 *   - lowest price since the ATH         -> Binance daily candles (intraday low),
 *                                           fallback: BtcDailyPrice closes, then LAST_KNOWN
 *   - BTC held                           -> sum of BitcoinWallet.balanceBtc
 *   - averages, projections, predictions, predictability scores, growth table,
 *     evolution chart                    -> recomputed from the numbers below
 *   - a NEW ATH above the one stored in LATEST_CYCLE_START closes the previous
 *     cycle automatically (its bottom = lowest candle between the two ATHs).
 *
 * What is MANUAL:
 *   1. CYCLES below: finished cycles only. When the page shows an
 *      auto-closed cycle (yellow banner), copy it here with verified numbers
 *      (ATH/bottom date + price from 2+ public sources, e.g. Glassnode,
 *      CryptoQuant, Binance/Bitstamp daily candles) and update
 *      LATEST_CYCLE_START to the new ATH. Remove nothing else.
 *   2. New strategy tabs: add a component next to CyclesTab/PredictionsTab and
 *      register it in CyclePageClient.tsx (TABS). To compare strategies on
 *      predictability, give each one a `predict(history)` and score it with
 *      scoreMethods() below (walk-forward: predict each past cycle using only
 *      the cycles before it).
 *   3. LAST_KNOWN: refresh these fallback values when you touch this file.
 *
 * Sanity checks after any change:
 *   - drops in CYCLES should be negative and shrinking (-93, -85, -83, -77 ...)
 *   - page must still render with no network (fallbacks), check the banner
 *   - publish: copy files, user runs git add/commit/push from Terminal (see CLAUDE.md)
 *
 * Ready-made prompt:
 *   "Update the BTC cycle page: check whether the current cycle closed or a
 *    new ATH was made, verify the numbers in btc-cycles.ts against public
 *    sources, add the finished cycle to CYCLES, refresh LAST_KNOWN, run
 *    eslint + tsc on the changed files, and give me the git commands."
 * ---------------------------------------------------------------------------
 */

export type Cycle = {
    name: string;
    athDate: string; // YYYY-MM-DD
    athPrice: number;
    lowDate: string;
    lowPrice: number;
};

/** Finished cycles, oldest first. Figures differ slightly between sources. */
export const CYCLES: Cycle[] = [
    { name: "2011", athDate: "2011-06-08", athPrice: 31.91, lowDate: "2011-11-18", lowPrice: 2.05 },
    { name: "2013-2015", athDate: "2013-11-30", athPrice: 1150, lowDate: "2015-01-14", lowPrice: 172 },
    { name: "2017-2018", athDate: "2017-12-16", athPrice: 19665, lowDate: "2018-12-15", lowPrice: 3236 },
    { name: "2021-2022", athDate: "2021-11-10", athPrice: 69044, lowDate: "2022-11-21", lowPrice: 15476 },
];

/** ATH that started the cycle currently in progress (as of the last manual update). */
export const LATEST_CYCLE_START = { athDate: "2025-10-06", athPrice: 126080 };

/** Fallbacks used only when every live source fails (flagged as stale in the UI). */
export const LAST_KNOWN = {
    lowDate: "2026-12-05",
    lowPrice: 40800,
    price: 46700,
    asOf: "2026-12-12",
};

export type CurrentCycle = {
    athDate: string;
    athPrice: number;
    lowDate: string; // lowest price since the ATH, so far
    lowPrice: number;
    price: number; // current price
};

// ---------------------------------------------------------------------------
// Formatting + date helpers
// ---------------------------------------------------------------------------

export const fmtUsd = (n: number) => (n < 0 ? "-" : "") + "$" + Math.round(Math.abs(n)).toLocaleString("en-US");

export function pct(n: number, digits = 1): string {
    const s = n.toFixed(digits);
    return (n > 0 ? "+" : "") + (s === "-0" || s === "-0.0" ? s.slice(1) : s) + "%";
}

const MS_DAY = 86_400_000;
export const toMs = (d: string) => Date.parse(d + "T00:00:00Z");
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / MS_DAY);
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * MS_DAY).toISOString().slice(0, 10);

/** "5 mo", "2.9 yr" */
export function durShort(days: number): string {
    const m = days / 30.44;
    return m < 24 ? Math.round(m) + " mo" : (m / 12).toFixed(1) + " yr";
}
/** "5 months", "2.9 years" */
export function durLong(days: number): string {
    const m = days / 30.44;
    return m < 24 ? Math.round(m) + " months" : (m / 12).toFixed(1) + " years";
}

const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

/** Straight line through the points, extended one step forward. */
export function linearForecast(ys: number[]): number {
    const n = ys.length;
    if (n < 2) return ys[0] ?? 0;
    const mx = (n - 1) / 2;
    const my = avg(ys);
    let num = 0;
    let den = 0;
    ys.forEach((y, x) => {
        num += (x - mx) * (y - my);
        den += (x - mx) ** 2;
    });
    return my + (num / den) * (n - mx);
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export type CycleRow = Cycle & {
    drop: number; // % (negative)
    rise: number; // % bottom -> next ATH
    mult: number;
    daysDown: number; // ATH -> bottom
    daysUp: number; // bottom -> next ATH
    nextAthDate: string;
    nextAthPrice: number;
};

export type Method = { name: string; drop: number; price: number };
export type Score = { name: string; errors: number[]; mae: number };

export type EvoPoint = {
    kind: "ath" | "low" | "proj";
    price: number;
    date?: string;
    current?: boolean;
};

export type GrowthCell = { pct: number; from: number; to: number; days: number; open: boolean };

export type CycleModel = {
    rows: CycleRow[];
    cur: CurrentCycle & { drop: number; daysSoFar: number; dayNow: number };
    avgDrop: number;
    avgRise: number;
    avgDrop3: number;
    avgDaysDown: number;
    avgDaysUp: number;
    projection: {
        drop: number;
        rise: number;
        bottom: number;
        bottomDate: string;
        nextAth: number;
        nextAthDate: string;
        daysDown: number;
        daysUp: number;
        nextAthSameRiseAsLast: number; // projected bottom * (1 + last cycle rise)
    };
    methods: Method[];
    scores: Score[]; // sorted best first
    timing: { min: number; max: number; avg: number; date: string; passed: boolean };
    riseFromLow: { lastMult: number; trendMult: number; last: number; trend: number };
    evo: EvoPoint[];
    growth: { heads: string[]; bottoms: GrowthCell[]; aths: GrowthCell[] };
};

type Predictor = { name: string; fn: (h: number[]) => number };
export const DROP_METHODS: Predictor[] = [
    { name: "Average of all cycles", fn: (h) => avg(h) },
    { name: "Average of the last 3", fn: (h) => avg(h.slice(-3)) },
    { name: "Same as last cycle", fn: (h) => h[h.length - 1] },
    { name: "Linear trend", fn: (h) => linearForecast(h) },
];

/** Walk-forward test: each method predicts every cycle (from the 3rd on) using only earlier cycles. */
export function scoreMethods(mag: number[], methods: Predictor[] = DROP_METHODS): Score[] {
    const scores = methods.map((m) => {
        const errors: number[] = [];
        for (let i = 2; i < mag.length; i++) errors.push(Math.abs(m.fn(mag.slice(0, i)) - mag[i]));
        return { name: m.name, errors, mae: errors.length ? avg(errors) : NaN };
    });
    return scores.sort((a, b) => (a.mae || 1e9) - (b.mae || 1e9));
}

export function buildModel(finished: Cycle[], current: CurrentCycle, asOf: string): CycleModel {
    const next = (i: number) => (i < finished.length - 1 ? finished[i + 1] : { athDate: current.athDate, athPrice: current.athPrice });
    const rows: CycleRow[] = finished.map((c, i) => {
        const n = next(i);
        return {
            ...c,
            drop: (c.lowPrice / c.athPrice - 1) * 100,
            rise: (n.athPrice / c.lowPrice - 1) * 100,
            mult: n.athPrice / c.lowPrice,
            daysDown: daysBetween(c.athDate, c.lowDate),
            daysUp: daysBetween(c.lowDate, n.athDate),
            nextAthDate: n.athDate,
            nextAthPrice: n.athPrice,
        };
    });

    const cur = {
        ...current,
        drop: (current.lowPrice / current.athPrice - 1) * 100,
        daysSoFar: daysBetween(current.athDate, current.lowDate),
        dayNow: daysBetween(current.athDate, asOf),
    };

    const drops = rows.map((r) => r.drop);
    const mag = drops.map((d) => -d);
    const avgDrop = avg(drops);
    const avgRise = avg(rows.map((r) => r.rise));
    const avgDaysDown = Math.round(avg(rows.map((r) => r.daysDown)));
    const avgDaysUp = Math.round(avg(rows.map((r) => r.daysUp)));

    const bottom = current.athPrice * (1 + avgDrop / 100);
    const nextAth = bottom * (1 + avgRise / 100);
    const bottomDate = addDays(current.athDate, avgDaysDown);
    const lastRise = rows[rows.length - 1].rise;

    const methods: Method[] = DROP_METHODS.map((m) => {
        const drop = m.fn(mag);
        return { name: m.name, drop, price: current.athPrice * (1 - drop / 100) };
    });

    const last3Days = rows.slice(-3).map((r) => r.daysDown);
    const tAvg = Math.round(avg(last3Days));
    const tDate = addDays(current.athDate, tAvg);

    const mults = rows.map((r) => r.mult);
    const lastMult = mults[mults.length - 1];
    const trendMult = Math.exp(linearForecast(mults.map(Math.log)));

    const evo: EvoPoint[] = [];
    rows.forEach((r) => {
        evo.push({ kind: "ath", price: r.athPrice, date: r.athDate });
        evo.push({ kind: "low", price: r.lowPrice, date: r.lowDate });
    });
    evo.push({ kind: "ath", price: current.athPrice, date: current.athDate });
    evo.push({ kind: "low", price: current.lowPrice, date: current.lowDate, current: true });
    evo.push({ kind: "proj", price: bottom });

    const bot = [...rows.map((r) => ({ p: r.lowPrice, d: r.lowDate })), { p: current.lowPrice, d: current.lowDate }];
    const ath = [...rows.map((r) => ({ p: r.athPrice, d: r.athDate })), { p: current.athPrice, d: current.athDate }];
    const cell = (a: { p: number; d: string }, b: { p: number; d: string }, open: boolean): GrowthCell => ({
        pct: (b.p / a.p - 1) * 100,
        from: a.p,
        to: b.p,
        days: daysBetween(a.d, b.d),
        open,
    });

    return {
        rows,
        cur,
        avgDrop,
        avgRise,
        avgDrop3: avg(drops.slice(-3)),
        avgDaysDown,
        avgDaysUp,
        projection: {
            drop: avgDrop,
            rise: avgRise,
            bottom,
            bottomDate,
            nextAth,
            nextAthDate: addDays(bottomDate, avgDaysUp),
            daysDown: avgDaysDown,
            daysUp: avgDaysUp,
            nextAthSameRiseAsLast: bottom * (1 + lastRise / 100),
        },
        methods,
        scores: scoreMethods(mag),
        timing: { min: Math.min(...last3Days), max: Math.max(...last3Days), avg: tAvg, date: tDate, passed: tDate <= asOf },
        riseFromLow: { lastMult, trendMult, last: current.lowPrice * lastMult, trend: current.lowPrice * trendMult },
        evo,
        growth: {
            heads: rows.map((r, i) => `${r.name} → ${i < rows.length - 1 ? rows[i + 1].name : "Current"}`),
            bottoms: rows.map((_, i) => cell(bot[i], bot[i + 1], i === rows.length - 1)),
            aths: rows.map((_, i) => cell(ath[i], ath[i + 1], false)),
        },
    };
}

/** Text for the hover tooltip on a projected / predicted price. */
export function priceTip(label: string, target: number, price: number, low: number): string {
    const d = (target / price - 1) * 100;
    const l = (target / low - 1) * 100;
    const dir = target < price ? "fall" : "rise";
    const abs = Math.abs(target - price);
    return [
        `${label}: ${fmtUsd(target)}`,
        `Current price: ${fmtUsd(price)}`,
        `Still to ${dir} from current price: ${pct(d)} (${target < price ? "-" : "+"}${fmtUsd(abs)})`,
        `From lowest so far (${fmtUsd(low)}): ${pct(l)}`,
    ].join("\n");
}
