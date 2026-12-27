import "server-only";

/** One worker (miner) as a pool reports it. Hashrates are in GH/s. */
export interface WorkerStat {
    name: string;
    /** Average over the last hour where the pool gives it, else the current figure. */
    ghs1h: number;
    /** What the worker does right now (the pool's short average, a few minutes). */
    ghsNow: number;
    /** Highest share difficulty the pool remembers for this worker (0 when it does not say). */
    best: number;
}

async function getJson(url: string, ms = 10000): Promise<unknown> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
        const r = await fetch(url, { signal: ctl.signal, cache: "no-store", headers: { accept: "application/json" } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
    } finally {
        clearTimeout(t);
    }
}

/** ckpool writes hashrates as text such as "1.85T" or "965G"; numbers are taken as H/s. Returns H/s. */
export function parseHashrate(v: unknown): number | null {
    if (v == null) return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const m = String(v).trim().match(/^([\d.]+)\s*([KMGTPE]?)/i);
    if (!m) return null;
    const mult = ({ "": 1, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18 } as Record<string, number>)[m[2].toUpperCase()];
    const n = parseFloat(m[1]) * mult;
    return Number.isFinite(n) ? n : null;
}

/** Servers of one pool share the stats of an address: every ckpool server is "ck", both Mineshop servers are "ms". */
export const poolFamily = (pool: string) => (pool === "ms" || pool === "md" ? "ms" : pool === "at" || pool === "pp" ? pool : "ck");

/** Stats URL of the pools that answer in ckpool's format: Mineshop (both servers, one account), else ckpool (every server, one account). */
export const ckStatsUrl = (pool: string, addr: string) =>
    pool === "ms" || pool === "md" ? `https://solo.mineshop.eu/api/miner.php?wallet=${encodeURIComponent(addr)}` : `https://solo.ckpool.org/users/${encodeURIComponent(addr)}`;

/** "bc1q….602" -> "602"; a worker with no name after the address stays as it is. */
const workerName = (full: unknown) => {
    const s = String(full ?? "");
    return s.split(".").slice(1).join(".") || s;
};

/** The workers of one address on one pool, with their 1-hour hashrate in GH/s. Throws when the pool cannot be read. */
export async function fetchWorkerStats(pool: string, addr: string): Promise<WorkerStat[]> {
    const a = encodeURIComponent(addr);
    if (pool === "at") {
        const j = (await getJson(`https://w9hv08n3kh.execute-api.us-east-1.amazonaws.com/prod/api/v2/dashboard/${a}`)) as {
            workers?: { name?: string; avgHashrate1h?: number | string; currentHashrate?: number | string; bestShare?: { difficulty?: number } }[];
            bestShare?: { difficulty?: number; worker?: string };
        };
        const list = (j.workers ?? []).map((w) => ({
            name: workerName(w.name),
            ghs1h: (Number(w.avgHashrate1h ?? w.currentHashrate) || 0) / 1e9,
            ghsNow: (Number(w.currentHashrate ?? w.avgHashrate1h) || 0) / 1e9,
            best: Number(w.bestShare?.difficulty) || 0,
        }));
        // the address record may belong to a worker that has since left the pool
        const top = j.bestShare?.worker ? { name: workerName(j.bestShare.worker), best: Number(j.bestShare.difficulty) || 0 } : null;
        if (top && !list.some((w) => w.name === top.name)) list.push({ name: top.name, ghs1h: 0, ghsNow: 0, best: top.best });
        return list;
    }
    if (pool === "pp") {
        const j = (await getJson(`https://public-pool.io:40557/api/client/${a}`)) as { workers?: { name?: string; hashRate?: number | string; bestDifficulty?: number | string }[] };
        return (j.workers ?? []).map((w) => ({ name: String(w.name ?? ""), ghs1h: (Number(w.hashRate) || 0) / 1e9, ghsNow: (Number(w.hashRate) || 0) / 1e9, best: Number(w.bestDifficulty) || 0 }));
    }
    const j = (await getJson(ckStatsUrl(pool, addr))) as { worker?: { workername?: string; hashrate1hr?: unknown; hashrate5m?: unknown; hashrate1m?: unknown; bestever?: number | string; bestshare?: number | string }[] };
    return (j.worker ?? []).map((w) => ({
        name: workerName(w.workername),
        ghs1h: (parseHashrate(w.hashrate1hr ?? w.hashrate5m) ?? 0) / 1e9,
        ghsNow: (parseHashrate(w.hashrate5m ?? w.hashrate1m ?? w.hashrate1hr) ?? 0) / 1e9,
        best: Number(w.bestever ?? w.bestshare) || 0,
    }));
}
