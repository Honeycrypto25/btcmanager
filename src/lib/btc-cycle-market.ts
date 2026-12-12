import "server-only";
import { db } from "@/lib/db";
import { CYCLES, LAST_KNOWN, LATEST_CYCLE_START, addDays, type Cycle, type CurrentCycle } from "@/lib/btc-cycles";

/**
 * Live inputs for /btc/cycle (see the maintenance note in btc-cycles.ts).
 * Every source has a fallback, so the page always renders; `notes` says what fell back.
 */

export type CycleMarket = {
    current: CurrentCycle;
    /** Cycles closed automatically because a newer ATH appeared (copy them into CYCLES). */
    autoClosed: Cycle[];
    btcAmount: number;
    asOf: string; // YYYY-MM-DD (UTC)
    notes: string[];
};

const TIMEOUT_MS = 8000;
const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- provider JSON shapes are validated where used
async function getJson(url: string, revalidate = 300): Promise<any> {
    const res = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
}

type Candle = { date: string; low: number; close: number };

/** Daily BTCUSDT candles from `fromDate` (inclusive) until today. */
async function fetchCandles(fromDate: string): Promise<Candle[]> {
    const start = Date.parse(fromDate + "T00:00:00Z");
    for (const base of ["https://data-api.binance.vision", "https://api.binance.com"]) {
        try {
            const rows = (await getJson(`${base}/api/v3/klines?symbol=BTCUSDT&interval=1d&startTime=${start}&limit=1000`)) as string[][];
            if (Array.isArray(rows) && rows.length > 0) {
                return rows.map((r) => ({ date: dayKey(Number(r[0])), low: parseFloat(r[3]), close: parseFloat(r[4]) }));
            }
        } catch (err) {
            console.warn("[btc-cycle-market] klines failed:", (err as Error).message);
        }
    }
    return [];
}

function lowest(candles: Candle[], fromDate: string, toDate?: string): { date: string; price: number } | null {
    let best: { date: string; price: number } | null = null;
    for (const c of candles) {
        if (c.date < fromDate || (toDate && c.date > toDate)) continue;
        if (!Number.isFinite(c.low) || c.low <= 0) continue;
        if (!best || c.low < best.price) best = { date: c.date, price: c.low };
    }
    return best;
}

export async function getCycleMarket(): Promise<CycleMarket> {
    const notes: string[] = [];
    const asOf = dayKey(Date.now());

    // 1) ATH + current price (CoinGecko)
    let athPrice: number = LATEST_CYCLE_START.athPrice;
    let athDate: string = LATEST_CYCLE_START.athDate;
    let price: number = LAST_KNOWN.price;
    let priceLive = false;
    try {
        const cg = await getJson(
            "https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false"
        );
        const md = cg?.market_data;
        if (md?.ath?.usd && md?.ath_date?.usd) {
            athPrice = Number(md.ath.usd);
            athDate = String(md.ath_date.usd).slice(0, 10);
        } else notes.push("ATH from stored values (CoinGecko did not answer).");
        if (md?.current_price?.usd) {
            price = Number(md.current_price.usd);
            priceLive = true;
        }
    } catch (err) {
        console.warn("[btc-cycle-market] coingecko failed:", (err as Error).message);
        notes.push("ATH and price from stored values (CoinGecko did not answer).");
    }

    // 2) Lowest price since the ATH (and since the stored ATH, in case a new cycle started)
    const stored = LATEST_CYCLE_START;
    const candles = await fetchCandles(stored.athDate);
    if (candles.length && !priceLive) price = candles[candles.length - 1].close;

    const autoClosed: Cycle[] = [];
    const newCycle = athDate > addDays(stored.athDate, 30);
    if (newCycle) {
        const bottom = lowest(candles, addDays(stored.athDate, 1), athDate);
        if (bottom) {
            autoClosed.push({
                name: `${stored.athDate.slice(0, 4)}-${bottom.date.slice(0, 4)}`,
                athDate: stored.athDate,
                athPrice: stored.athPrice,
                lowDate: bottom.date,
                lowPrice: bottom.price,
            });
            notes.push(`A new ATH (${athDate}) closed the previous cycle automatically. Add it to CYCLES in btc-cycles.ts.`);
        } else {
            notes.push("A new ATH was detected but the price history was unavailable to close the previous cycle.");
        }
    }

    let low = lowest(candles, addDays(athDate, 1));
    if (!low) {
        // fallback: daily closes already stored for the BTC charts
        try {
            const row = await db.btcDailyPrice.findFirst({ where: { date: { gt: athDate } }, orderBy: { priceUsd: "asc" } });
            if (row) {
                low = { date: row.date, price: Number(row.priceUsd) };
                notes.push("Lowest price from stored daily closes (candles unavailable), so it can be slightly above the intraday low.");
            }
        } catch (err) {
            console.warn("[btc-cycle-market] db low failed:", (err as Error).message);
        }
    }
    if (!low) {
        low = { date: LAST_KNOWN.lowDate, price: LAST_KNOWN.lowPrice };
        notes.push("Lowest price from stored values (no price history available).");
    }
    // the current price can be a new low that today's candle does not show yet
    if (price < low.price) low = { date: asOf, price };

    // 3) BTC held
    let btcAmount = 0;
    try {
        const wallets = await db.bitcoinWallet.findMany({ select: { balanceBtc: true } });
        btcAmount = wallets.reduce((s, w) => s + (w.balanceBtc ?? 0), 0);
    } catch (err) {
        console.warn("[btc-cycle-market] wallets failed:", (err as Error).message);
    }

    return {
        current: { athDate, athPrice, lowDate: low.date, lowPrice: low.price, price },
        autoClosed,
        btcAmount,
        asOf,
        notes,
    };
}

export function allFinishedCycles(m: CycleMarket): Cycle[] {
    return [...CYCLES, ...m.autoClosed];
}
