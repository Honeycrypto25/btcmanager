/**
 * The arithmetic of the reward split (no database, no network), see split.ts for how the numbers are collected.
 *
 * Example: one Bitaxe of 1.8 TH/s owned 100% by A, plus an Avalon of 3.6 TH/s owned 50/50 by A and B:
 * A = 1.8 + 1.8 = 3.6, B = 1.8, total 5.4 -> A 66.7%, B 33.3%.
 */

export const UNASSIGNED = "Unassigned";

export interface Owner {
    person: string;
    percent: number;
}

export interface ShareRow {
    person: string;
    /** In TH/s-hours (the sum of hourly samples / 1000). */
    work: number;
    sharePct: number;
}

/** key = "pool:address:worker" */
export const workerKey = (pool: string, addr: string, worker: string) => `${pool}:${addr}:${worker || "default"}`;
export const keyParts = (key: string) => {
    const [pool, address, ...rest] = key.split(":");
    return { pool, address, worker: rest.join(":") };
};

/** Pure: per-person shares from per-worker work and owners. A worker without owners counts as "Unassigned". */
export function computeShares(work: Record<string, number>, owners: Record<string, Owner[]>): { rows: ShareRow[]; total: number } {
    const per = new Map<string, number>();
    let total = 0;
    for (const [key, w] of Object.entries(work)) {
        if (!(w > 0)) continue;
        total += w;
        const list = owners[key] ?? [];
        const sum = list.reduce((a, o) => a + o.percent, 0);
        if (list.length === 0 || !(sum > 0)) {
            per.set(UNASSIGNED, (per.get(UNASSIGNED) ?? 0) + w);
            continue;
        }
        for (const o of list) per.set(o.person, (per.get(o.person) ?? 0) + (w * o.percent) / sum); // divided by the sum so a total of 99.9 % does not leak
    }
    const rows = [...per.entries()]
        .map(([person, w]) => ({ person, work: w, sharePct: total > 0 ? (w / total) * 100 : 0 }))
        .sort((a, b) => b.work - a.work);
    return { rows, total };
}

/** Splits sats by share, rounded down; the remainder goes to the first (largest) row so the parts add up exactly. */
export function splitSats(rows: ShareRow[], rewardSats: number): number[] {
    const parts = rows.map((r) => Math.floor((rewardSats * r.sharePct) / 100));
    if (parts.length > 0) parts[0] += rewardSats - parts.reduce((a, b) => a + b, 0);
    return parts;
}

const HOUR_MS = 3600000;

/**
 * Work (TH/s-hours) not yet in a saved sample: the worker's hashrate now (TH/s) times the time since its last sample,
 * at most one hour, because one sample stands for one hour. Zero for a worker with no sample yet.
 */
export function liveExtra(thsNow: number, lastSampleMs: number, nowMs: number): number {
    if (!(thsNow > 0) || !(lastSampleMs > 0)) return 0;
    const elapsed = Math.min(Math.max(nowMs - lastSampleMs, 0), HOUR_MS);
    return (thsNow * elapsed) / HOUR_MS;
}
