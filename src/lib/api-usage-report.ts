import "server-only";
import { unstable_cache } from "next/cache";
import { db } from "@/lib/db";

const DAY = 86_400_000;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

// 1inch free plan: 100k requests per plan cycle; the cycle of this account starts on the 21st.
const ONEINCH_LIMIT = Number(process.env.ONEINCH_MONTHLY_LIMIT) || 100_000;
const ONEINCH_CYCLE_START_DAY = Number(process.env.ONEINCH_CYCLE_START_DAY) || 21;
// Alchemy free plan: 30M compute units per calendar month (UTC).
const ALCHEMY_LIMIT = Number(process.env.ALCHEMY_MONTHLY_CU_LIMIT) || 30_000_000;
// Neon free plan: 100 compute-unit hours per project per month.
const NEON_LIMIT_CU_HOURS = Number(process.env.NEON_MONTHLY_CU_HOURS) || 100;
// Cloudflare Workers free plan: 100,000 requests per day.
const CF_DAILY_LIMIT = Number(process.env.CLOUDFLARE_DAILY_REQUEST_LIMIT) || 100_000;
const CF_ACCOUNT_ID = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "6263d0aab4423208d546973fe3b2044a").trim();
const CF_WORKER = (process.env.CLOUDFLARE_WORKER_NAME ?? "ladder-trigger").trim();
const NEON_PROJECT_ID = (process.env.NEON_PROJECT_ID ?? "steep-river-75618245").trim();

export interface UsageDay {
    day: string; // yyyy-mm-dd (UTC)
    total: number;
    parts: Record<string, number>; // series name → requests
}

export interface CountedUsage {
    days: UsageDay[]; // last 30 days, oldest first
    series: string[];
    today: number;
    last7: number;
    last30: number;
    limited30: number; // HTTP 429 responses
    errors30: number;
    countedSince: string | null; // first day the platform counted anything
    monthlyPace: number; // average of the last 7 counted days × 30
}

export interface ApiUsageReport {
    generatedAt: string;
    oneinch: CountedUsage & { limit: number; cycleStart: string; cycleEnd: string; cycleTotal: number; byChain: Record<string, number> };
    jupiter: CountedUsage;
    jupiterErrors: { id: string; at: string; endpoint: string; source: string | null; status: number | null; message: string | null }[]; // newest first
    alchemy: {
        configured: boolean;
        error: string | null;
        days: { day: string; cu: number }[];
        monthTotal: number;
        limit: number;
        monthlyPace: number;
        recordedSince: string | null; // first day stored — Alchemy's free plan only returns the last couple of days
        monthStart: string;
    };
    cloudflare: {
        configured: boolean;
        error: string | null;
        worker: string;
        days: { day: string; requests: number; errors: number; subrequests: number }[]; // last 30 days (UTC), oldest first
        today: number;
        last7: number;
        last30: number;
        errors30: number;
        dailyLimit: number;
    };
    neon: {
        configured: boolean;
        error: string | null;
        days: { day: string; hours: number }[]; // active compute hours per day (derived from stored daily readings)
        periodCuHours: number; // compute-unit hours used in the current Neon billing period
        limitCuHours: number;
        activeHoursToday: number | null;
        monthlyPace: number; // CU-hours projected for a month
        recordedSince: string | null;
        periodStart: string | null;
    };
}

const CHAIN_NAMES: Record<string, string> = { "8453": "Base", "56": "BNB", "137": "Polygon", "1": "Ethereum" };
const ONEINCH_PRODUCTS: Record<string, string> = { swap: "Swap API", orderbook: "Orderbook API" };

type Row = { provider: string; bucket: string; day: Date; count: number; limited: number; errors: number };

function summarize(rows: Row[], now: Date, seriesOf: (bucket: string) => string, firstDay: Date | null): CountedUsage {
    const byDay = new Map<string, UsageDay>();
    for (let i = 29; i >= 0; i--) {
        const key = dayKey(new Date(now.getTime() - i * DAY));
        byDay.set(key, { day: key, total: 0, parts: {} });
    }
    const series = new Set<string>();
    let limited30 = 0;
    let errors30 = 0;
    for (const r of rows) {
        const d = byDay.get(dayKey(r.day));
        if (!d) continue;
        const name = seriesOf(r.bucket);
        series.add(name);
        d.total += r.count;
        d.parts[name] = (d.parts[name] ?? 0) + r.count;
        limited30 += r.limited;
        errors30 += r.errors;
    }
    const days = [...byDay.values()];
    const sum = (list: UsageDay[]) => list.reduce((a, d) => a + d.total, 0);
    const countedSince = firstDay ? dayKey(firstDay) : null;
    // Pace from full counted days only (today is partial, days before counting started are empty).
    const full = days.slice(0, -1).filter((d) => countedSince !== null && d.day >= countedSince).slice(-7);
    const paceBase = full.length ? full : days.slice(-1);
    return {
        days,
        series: [...series].sort((a, b) => (a === "Swap API" ? -1 : b === "Swap API" ? 1 : a.localeCompare(b))),
        today: days[days.length - 1].total,
        last7: sum(days.slice(-7)),
        last30: sum(days),
        limited30,
        errors30,
        countedSince,
        monthlyPace: Math.round((sum(paceBase) / paceBase.length) * 30),
    };
}

function oneInchCycle(now: Date): { start: Date; end: Date } {
    const y = now.getUTCFullYear();
    const m = now.getUTCMonth();
    const start = now.getUTCDate() >= ONEINCH_CYCLE_START_DAY ? new Date(Date.UTC(y, m, ONEINCH_CYCLE_START_DAY)) : new Date(Date.UTC(y, m - 1, ONEINCH_CYCLE_START_DAY));
    const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, ONEINCH_CYCLE_START_DAY));
    return { start, end: new Date(next.getTime() - DAY) };
}

/**
 * Reads the official compute-unit usage from Alchemy's Admin API (needs ALCHEMY_ACCESS_KEY — an access
 * key with the Usage API permission, not the app API key) and stores each day in ApiUsageDaily.
 * The free plan only returns the last couple of days, so the month is rebuilt from what was stored:
 * the page load and the daily cron both call this, which keeps every day covered.
 */
// Alchemy rate-limits "distinct usage queries", so the same query (fixed start/end of day) is reused and
// its result cached for 30 minutes. A failed read throws, which keeps it out of the cache.
const fetchAlchemyDays = unstable_cache(
    async (startIso: string, endIso: string): Promise<{ day: string; cu: number }[]> => {
        const res = await fetch("https://admin-api.alchemy.com/v1/usage/time-series", {
            method: "POST",
            headers: { Authorization: `Bearer ${(process.env.ALCHEMY_ACCESS_KEY ?? "").trim()}`, "Content-Type": "application/json" },
            body: JSON.stringify({ startTime: startIso, endTime: endIso, granularity: "day" }),
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(res.status === 429 ? "Alchemy limitează citirile de consum (429) — reîncearcă peste câteva minute" : `Alchemy a răspuns ${res.status}: ${text.slice(0, 200)}`);
        const json = JSON.parse(text) as { data?: { data?: { startTime: string; amount: string }[] } };
        return (json.data?.data ?? []).map((b) => ({ day: b.startTime.slice(0, 10), cu: Math.round(Number(b.amount) || 0) }));
    },
    ["alchemy-usage-days"],
    { revalidate: 1800 },
);

export async function snapshotAlchemyUsage(now = new Date()): Promise<{ configured: boolean; error: string | null }> {
    if (!process.env.ALCHEMY_ACCESS_KEY) return { configured: false, error: null };
    try {
        const y = now.getUTCFullYear();
        const m = now.getUTCMonth();
        const monthStart = new Date(Date.UTC(y, m, 1));
        const endOfToday = new Date(Date.UTC(y, m, now.getUTCDate(), 23, 59, 59, 999));
        for (const b of await fetchAlchemyDays(monthStart.toISOString(), endOfToday.toISOString())) {
            const day = new Date(`${b.day}T00:00:00.000Z`);
            await db.apiUsageDaily.upsert({
                where: { provider_bucket_day: { provider: "alchemy", bucket: "cu", day } },
                create: { provider: "alchemy", bucket: "cu", day, count: b.cu },
                update: { count: b.cu }, // the latest reading of a day replaces the earlier (partial) one
            });
        }
        return { configured: true, error: null };
    } catch (err) {
        return { configured: true, error: err instanceof Error ? err.message : String(err) };
    }
}

/**
 * Reads this month's compute usage of the Neon project (Neon API, needs NEON_API_KEY) and keeps the latest reading
 * of each day in ApiUsageDaily (bucket "cu_s" = cumulative compute-unit seconds this billing period, "act_s" =
 * cumulative active seconds). Daily usage is the difference between consecutive days.
 */
export async function snapshotNeonUsage(now = new Date()): Promise<{ configured: boolean; error: string | null; periodStart: string | null }> {
    const key = (process.env.NEON_API_KEY ?? "").trim();
    if (!key) return { configured: false, error: null, periodStart: null };
    try {
        const res = await fetch(`https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}`, {
            headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`Neon a răspuns ${res.status}: ${text.slice(0, 160)}`);
        const p = (JSON.parse(text) as { project?: Record<string, unknown> }).project ?? {};
        const active = Number(p.active_time_seconds ?? p.active_time ?? 0) || 0;
        const compute = Number(p.compute_time_seconds ?? 0) || active * 0.25; // 0.25 CU = this project's fixed size
        const day = new Date(`${dayKey(now)}T00:00:00.000Z`);
        for (const [bucket, count] of [["cu_s", Math.round(compute)], ["act_s", Math.round(active)]] as const) {
            await db.apiUsageDaily.upsert({
                where: { provider_bucket_day: { provider: "neon", bucket, day } },
                create: { provider: "neon", bucket, day, count },
                update: { count },
            });
        }
        const ps = typeof p.consumption_period_start === "string" ? p.consumption_period_start.slice(0, 10) : null;
        return { configured: true, error: null, periodStart: ps };
    } catch (err) {
        return { configured: true, error: err instanceof Error ? err.message : String(err), periodStart: null };
    }
}

/**
 * Requests of the Cloudflare Worker that triggers the ladder, read from Cloudflare's GraphQL Analytics API
 * (needs CLOUDFLARE_API_TOKEN — an API token with "Account Analytics: Read"). Cached for 10 minutes.
 */
const fetchCloudflareDays = unstable_cache(
    async (fromIso: string, toIso: string): Promise<{ day: string; requests: number; errors: number; subrequests: number }[]> => {
        const query = `query ($acc: String!, $from: Time!, $to: Time!, $name: String!) {
  viewer { accounts(filter: { accountTag: $acc }) {
    workersInvocationsAdaptive(limit: 1000, filter: { datetime_geq: $from, datetime_leq: $to, scriptName: $name }, orderBy: [date_ASC]) {
      dimensions { date }
      sum { requests errors subrequests }
    }
  } }
}`;
        const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
            method: "POST",
            headers: { Authorization: `Bearer ${(process.env.CLOUDFLARE_API_TOKEN ?? "").trim()}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query, variables: { acc: CF_ACCOUNT_ID, from: fromIso, to: toIso, name: CF_WORKER } }),
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`Cloudflare a răspuns ${res.status}: ${text.slice(0, 200)}`);
        const json = JSON.parse(text) as {
            errors?: { message: string }[] | null;
            data?: { viewer?: { accounts?: { workersInvocationsAdaptive?: { dimensions: { date: string }; sum: { requests: number; errors: number; subrequests: number } }[] }[] } };
        };
        if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join("; ").slice(0, 200));
        const rows = json.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive ?? [];
        const byDay = new Map<string, { requests: number; errors: number; subrequests: number }>();
        for (const r of rows) {
            const cur = byDay.get(r.dimensions.date) ?? { requests: 0, errors: 0, subrequests: 0 };
            cur.requests += r.sum.requests;
            cur.errors += r.sum.errors;
            cur.subrequests += r.sum.subrequests;
            byDay.set(r.dimensions.date, cur);
        }
        return [...byDay.entries()].map(([day, v]) => ({ day, ...v }));
    },
    ["cloudflare-worker-days"],
    { revalidate: 600 },
);

async function loadCloudflare(now: Date): Promise<ApiUsageReport["cloudflare"]> {
    const base = { worker: CF_WORKER, dailyLimit: CF_DAILY_LIMIT };
    const empty = { days: [], today: 0, last7: 0, last30: 0, errors30: 0 };
    if (!process.env.CLOUDFLARE_API_TOKEN) return { configured: false, error: null, ...empty, ...base };
    try {
        const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
        const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59));
        const got = new Map((await fetchCloudflareDays(from.toISOString(), to.toISOString())).map((d) => [d.day, d]));
        const days = Array.from({ length: 30 }, (_, i) => {
            const day = dayKey(new Date(from.getTime() + i * DAY));
            return { day, requests: got.get(day)?.requests ?? 0, errors: got.get(day)?.errors ?? 0, subrequests: got.get(day)?.subrequests ?? 0 };
        });
        const sum = (list: typeof days, k: "requests" | "errors") => list.reduce((a, d) => a + d[k], 0);
        return { configured: true, error: null, days, today: days[days.length - 1].requests, last7: sum(days.slice(-7), "requests"), last30: sum(days, "requests"), errors30: sum(days, "errors"), ...base };
    } catch (err) {
        return { configured: true, error: err instanceof Error ? err.message : String(err), ...empty, ...base };
    }
}

async function loadNeon(now: Date): Promise<ApiUsageReport["neon"]> {
    const snap = await snapshotNeonUsage(now);
    const rows = await db.apiUsageDaily.findMany({ where: { provider: "neon", bucket: "act_s", day: { gte: new Date(now.getTime() - 40 * DAY) } }, orderBy: { day: "asc" } });
    const cu = await db.apiUsageDaily.findMany({ where: { provider: "neon", bucket: "cu_s", day: { gte: new Date(now.getTime() - 40 * DAY) } }, orderBy: { day: "asc" } });
    // Differences of the cumulative readings; a drop means the billing period restarted, so the reading itself is the day.
    const delta = (list: typeof rows) =>
        list.map((r, i) => {
            const prev = i > 0 ? list[i - 1].count : 0;
            return { day: dayKey(r.day), v: r.count >= prev ? r.count - prev : r.count };
        });
    const days = delta(rows).map((d) => ({ day: d.day, hours: d.v / 3600 }));
    const last = cu[cu.length - 1];
    const periodCuHours = last ? last.count / 3600 : 0;
    const cuDays = delta(cu).filter((d) => d.day < dayKey(now)).slice(-7);
    const monthlyPace = cuDays.length > 1 ? (cuDays.slice(1).reduce((a, d) => a + d.v, 0) / (cuDays.length - 1) / 3600) * 30 : 0;
    const first = rows[0];
    return {
        configured: snap.configured,
        error: snap.error,
        days: days.slice(1), // the first stored reading has no previous day to subtract
        periodCuHours,
        limitCuHours: NEON_LIMIT_CU_HOURS,
        activeHoursToday: days.length > 1 ? days[days.length - 1].hours : null, // needs a previous day to subtract
        monthlyPace,
        recordedSince: first ? dayKey(first.day) : null,
        periodStart: snap.periodStart,
    };
}

async function loadAlchemy(now: Date): Promise<ApiUsageReport["alchemy"]> {
    const snap = await snapshotAlchemyUsage(now);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [rows, first] = await Promise.all([
        db.apiUsageDaily.findMany({ where: { provider: "alchemy", day: { gte: monthStart } }, orderBy: { day: "asc" } }),
        db.apiUsageDaily.findFirst({ where: { provider: "alchemy" }, orderBy: { day: "asc" }, select: { day: true } }),
    ]);
    const days = rows.map((r) => ({ day: dayKey(r.day), cu: r.count }));
    const monthTotal = days.reduce((a, d) => a + d.cu, 0);
    const full = days.filter((d) => d.day < dayKey(now)).slice(-7);
    const monthlyPace = full.length ? Math.round((full.reduce((a, d) => a + d.cu, 0) / full.length) * 30) : 0;
    return { ...snap, days, monthTotal, limit: ALCHEMY_LIMIT, monthlyPace, recordedSince: first ? dayKey(first.day) : null, monthStart: dayKey(monthStart) };
}

export async function getApiUsageReport(): Promise<ApiUsageReport> {
    const now = new Date();
    const cycle = oneInchCycle(now);
    const from = new Date(Math.min(now.getTime() - 30 * DAY, cycle.start.getTime()));
    const [rows, firsts, alchemy, neon, cloudflare] = await Promise.all([
        db.apiUsageDaily.findMany({ where: { day: { gte: from } }, orderBy: { day: "asc" } }),
        db.apiUsageDaily.groupBy({ by: ["provider"], _min: { day: true } }),
        loadAlchemy(now),
        loadNeon(now),
        loadCloudflare(now),
    ]);
    // Errors are kept 14 days; older rows are removed here. The page must still open if this table cannot be read.
    await db.apiErrorLog.deleteMany({ where: { at: { lt: new Date(now.getTime() - 14 * DAY) } } }).catch(() => null);
    const jupiterErrors = await db.apiErrorLog.findMany({ where: { provider: "jupiter" }, orderBy: { at: "desc" }, take: 50 }).catch(() => []);
    const first = (p: string) => firsts.find((f) => f.provider === p)?._min.day ?? null;
    const oneinchRows = rows.filter((r) => r.provider === "1inch");
    const jupiterRows = rows.filter((r) => r.provider === "jupiter");

    const byChain: Record<string, number> = {};
    let cycleTotal = 0;
    for (const r of oneinchRows) {
        if (r.day.getTime() < cycle.start.getTime()) continue;
        cycleTotal += r.count;
        const chainId = r.bucket.split(":")[1];
        const name = chainId ? (CHAIN_NAMES[chainId] ?? `chain ${chainId}`) : "altele";
        byChain[name] = (byChain[name] ?? 0) + r.count;
    }

    return {
        generatedAt: now.toISOString(),
        oneinch: {
            ...summarize(oneinchRows, now, (b) => ONEINCH_PRODUCTS[b.split(":")[0]] ?? b.split(":")[0], first("1inch")),
            limit: ONEINCH_LIMIT,
            cycleStart: dayKey(cycle.start),
            cycleEnd: dayKey(cycle.end),
            cycleTotal,
            byChain,
        },
        jupiter: summarize(jupiterRows, now, (b) => b, first("jupiter")),
        jupiterErrors: jupiterErrors.map((e) => ({ id: e.id, at: e.at.toISOString(), endpoint: e.endpoint, source: e.source, status: e.status, message: e.message })),
        alchemy,
        neon,
        cloudflare,
    };
}
