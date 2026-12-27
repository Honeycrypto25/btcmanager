/**
 * How far a solo pool is from Romania and the UK. Globalping (globalping.io) asks real home connections in both
 * countries to open a TCP connection to the pool's stratum port. Used by the page ("Test now", from the browser) and
 * by the hourly cron. Free limit: 250 tests an hour per IP, and one pool costs 10.
 */

const API = "https://api.globalping.io/v1/measurements";

export const COUNTRIES = [
    { code: "RO", name: "Romania", probes: 5 },
    { code: "GB", name: "UK", probes: 5 },
] as const;
export type Country = (typeof COUNTRIES)[number]["code"];

export interface Pool {
    name: string;
    host: string;
    port: number;
}
export interface Sample {
    /** Median in ms, null when no connection got an answer. */
    ms: number | null;
    low: number | null;
    high: number | null;
    answered: number;
    asked: number;
}
export type Samples = Record<Country, Sample>;
export interface PoolView extends Pool {
    /** Test runs in the last 7 and 30 days; one run covers both countries. */
    tests: { d7: number; d30: number };
    last: Partial<Record<Country, Sample & { t: number }>>;
    avg: Partial<Record<Country, { d7: number | null; d30: number | null }>>;
}
export interface Overview {
    pools: PoolView[];
    /** First sample of the last 30 days, null when there is none. */
    since: number | null;
}
/** [time, Romania, UK] */
export type HistoryPoint = [number, number | null, number | null];

export const MAX_POOLS = 20;
export const DEFAULT_POOLS: Pool[] = [
    { name: "Mineshop DE", host: "stratum-de.solo.mineshop.eu", port: 3333 },
    { name: "Mineshop", host: "solo.mineshop.eu", port: 3333 },
    { name: "ckpool", host: "solo.ckpool.org", port: 3333 },
    { name: "ckpool DE", host: "desolo.ckpool.org", port: 3333 },
    { name: "public-pool.io", host: "public-pool.io", port: 3333 },
    { name: "AtlasPool", host: "solo.atlaspool.io", port: 3333 },
];

export const keyOf = (p: { host: string; port: number }) => `${p.host}:${p.port}`;

/** Accepts "host:port", with or without stratum+tcp:// in front. */
export function parseAddress(text: string): { host: string; port: number } | null {
    const m = text
        .trim()
        .toLowerCase()
        .match(/^(?:stratum\+tcp:\/\/)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+):(\d{1,5})\/?$/);
    const port = m ? Number(m[2]) : 0;
    return m && m[1].length <= 253 && port > 0 && port < 65536 ? { host: m[1], port } : null;
}

export class LimitError extends Error {}

interface Measurement {
    status: string;
    results: { probe: { country: string }; result: { stats?: { min: number | null } } }[];
}

function summary(m: Measurement, country: Country): Sample {
    const all = m.results.filter((x) => x.probe.country === country);
    const v = all.flatMap((x) => (typeof x.result.stats?.min === "number" ? [x.result.stats.min] : [])).sort((a, b) => a - b);
    const mid = v.length >> 1;
    return {
        ms: v.length ? (v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2) : null,
        low: v[0] ?? null,
        high: v[v.length - 1] ?? null,
        answered: v.length,
        asked: all.length,
    };
}

/** Tests the pools from the same connections, so the numbers compare. `done` runs as each pool finishes. */
export async function measure<P extends Pool>(pools: P[], done: (pool: P, result: Samples | Error) => void, token?: string): Promise<void> {
    const headers = { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    const start = async (p: Pool, locations: unknown) => {
        const r = await fetch(API, {
            method: "POST",
            headers,
            body: JSON.stringify({ type: "ping", target: p.host, locations, measurementOptions: { packets: 5, protocol: "TCP", port: p.port } }),
        });
        if (r.status === 429) throw new LimitError("Limit reached");
        if (!r.ok) throw new Error("Could not test");
        return ((await r.json()) as { id: string }).id;
    };
    const read = async (id: string): Promise<Samples> => {
        for (let i = 0; i < 25; i++) {
            await new Promise((ok) => setTimeout(ok, 1500));
            const r = await fetch(`${API}/${id}`, { cache: "no-store" });
            if (!r.ok) continue;
            const m = (await r.json()) as Measurement;
            if (m.status !== "in-progress") return { RO: summary(m, "RO"), GB: summary(m, "GB") };
        }
        throw new Error("No result");
    };
    const failed = (p: P) => (e: unknown) => done(p, e instanceof LimitError ? e : new Error(e instanceof Error && e.message === "No result" ? e.message : "Could not test"));

    let locations: unknown = COUNTRIES.map((c) => ({ country: c.code, tags: ["eyeball-network"], limit: c.probes }));
    const reads: Promise<void>[] = [];
    for (const p of pools) {
        try {
            const id = await start(p, locations);
            if (typeof locations !== "string") locations = id; // an earlier measurement id = use its connections again
            reads.push(read(id).then((r) => done(p, r), failed(p)));
        } catch (e) {
            failed(p)(e);
        }
    }
    await Promise.all(reads);
}
