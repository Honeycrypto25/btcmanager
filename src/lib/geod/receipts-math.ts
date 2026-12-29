/** Pure helpers for the GEOD receipts (no server imports, so the table can use them too). */

/** The first day of the history: transfers before it (the move to Solana) are not listed. */
export const GEOD_RECEIPTS_SINCE = "2026-12-24";

export type ReceiptKind = "reward" | "order" | "bridge" | "own" | "out";

export interface GeodReceiptRow {
    signature: string;
    at: string; // ISO
    amount: number;
    sender: string | null;
}

// Jupiter (swap and limit orders) and the Wormhole bridge. GEOD arriving through these is the bot's own money coming back.
const JUPITER = ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X", "jupoNjAxXgZ4rjzxzPMP4oxduvQsQtZzyknqvzYNrNu"];
const WORMHOLE = ["wormDTUJ6AWPNvk59vGQbDvGJmqbDTdgWgAqcLBCgUb", "worm2ZoG2kUd4vFXhvjh93UUH596ayRfgQ2MgjNMTth"];

/** What one transaction did to the wallet's GEOD. "reward" = came from outside: mined, or sent there by hand. */
export function classifyReceipt(delta: number, programs: Set<string>, walletSigned: boolean): ReceiptKind {
    if (delta <= 0) return "out";
    if (JUPITER.some((p) => programs.has(p))) return "order";
    if (WORMHOLE.some((p) => programs.has(p))) return "bridge";
    return walletSigned ? "own" : "reward";
}

export type Grouping = "day" | "week" | "month";

/** Period key of a day (YYYY-MM-DD, UTC): the day itself, the Monday of its week, or its month. */
export function periodKey(day: string, group: Grouping): string {
    if (group === "month") return day.slice(0, 7);
    if (group === "day") return day;
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
}

/** Totals per period between two days (inclusive), newest first; periods with nothing received show 0. */
export function sumByPeriod(rows: GeodReceiptRow[], group: Grouping, from: string, to: string): { key: string; amount: number; count: number }[] {
    const out = new Map<string, { key: string; amount: number; count: number }>();
    const end = Date.parse(`${to}T00:00:00Z`);
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86_400_000) {
        const key = periodKey(new Date(t).toISOString().slice(0, 10), group);
        if (!out.has(key)) out.set(key, { key, amount: 0, count: 0 });
    }
    for (const r of rows) {
        const day = r.at.slice(0, 10);
        if (day < from || day > to) continue;
        const p = out.get(periodKey(day, group));
        if (!p) continue;
        p.amount += r.amount;
        p.count += 1;
    }
    return [...out.values()].sort((a, b) => (a.key < b.key ? 1 : -1));
}
