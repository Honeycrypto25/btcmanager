"use server";

import { getServerSession } from "next-auth";
import { revalidatePath } from "@/lib/page-cache";
import { authOptions } from "@/lib/auth";
import { requireAdmin, requireSectionAccess } from "@/lib/permissions";
import { db } from "@/lib/db";
import { getSolPriceUsd } from "@/lib/solana/jupiter";
import { getUsdcBalance } from "@/lib/solana/wallet";
import { getPriceHistory } from "@/lib/price-history";
import { cancelAllLadderOrders, runLadderForUser } from "@/lib/solana/ladder";
import { computeLadder, type LadderLevel } from "@/lib/solana/ladder-levels";

async function userIdOf(): Promise<string> {
    const session = await getServerSession(authOptions);
    const id = (session?.user as { id?: string } | undefined)?.id;
    if (!id) throw new Error("Unauthorized");
    return id;
}

async function adminUserId(): Promise<string> {
    await requireAdmin();
    return userIdOf();
}

export interface LadderPlanDTO {
    enabled: boolean;
    budgetUsd: number;
    floorPriceUsd: number;
    stepPercent: number;
    skew: number;
    anchorPriceUsd: number;
    cycle: number;
    reserveUsd: number;
    depositToLend: boolean;
    lastRunAt: string | null;
    lastRunStatus: string | null;
    lastRunNote: string | null;
}

export interface LadderOrderDTO {
    id: string;
    cycle: number;
    levelIndex: number;
    status: string;
    limitPriceUsd: number;
    amountUsd: number;
    solPlanned: number;
    jupiterOrderKey: string;
    createdAt: string;
    filledAt: string | null;
    usdcSpent: number | null;
    solReceived: number | null;
    fillTx: string | null;
    depositStatus: string;
    depositedSol: number | null;
    depositTx: string | null;
    depositError: string | null;
}

export interface LadderPageData {
    plan: LadderPlanDTO | null;
    priceNow: number | null;
    usdcFree: number | null;
    levels: LadderLevel[];
    orders: LadderOrderDTO[];
    logs: { id: string; level: string; message: string; createdAt: string }[];
    spentUsd: number;
    solBought: number;
    solDeposited: number;
    lendConfigured: boolean;
    /** Daily closes (UTC) for the price chart. */
    daily: { day: string; close: number }[];
    error: string | null;
}

/** Live SOL price for the page's refresh (polled every minute while the page is open). */
export async function getLadderPrice(): Promise<number | null> {
    await requireSectionAccess("solana");
    return getSolPriceUsd().catch(() => null);
}

const n = (d: unknown) => (d === null || d === undefined ? null : Number(d));

export async function getLadderPageData(): Promise<LadderPageData> {
    await requireSectionAccess("solana");
    const userId = await userIdOf();
    const [planRow, orderRows, logRows, settings] = await Promise.all([
        db.solanaLadderPlan.findUnique({ where: { userId } }),
        db.solanaLadderOrder.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 300 }),
        db.solanaLadderLog.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 }),
        db.solanaSettings.findUnique({ where: { userId } }),
    ]);
    const [priceNow, usdcFree] = await Promise.all([
        getSolPriceUsd().catch(() => null),
        settings ? getUsdcBalance(settings.walletAddress).catch(() => null) : Promise.resolve(null),
    ]);

    const plan: LadderPlanDTO | null = planRow
        ? {
              enabled: planRow.enabled,
              budgetUsd: Number(planRow.budgetUsd),
              floorPriceUsd: Number(planRow.floorPriceUsd),
              stepPercent: Number(planRow.stepPercent),
              skew: Number(planRow.skew),
              anchorPriceUsd: Number(planRow.anchorPriceUsd),
              cycle: planRow.cycle,
              reserveUsd: Number(planRow.reserveUsd),
              depositToLend: planRow.depositToLend,
              lastRunAt: planRow.lastRunAt ? planRow.lastRunAt.toISOString() : null,
              lastRunStatus: planRow.lastRunStatus,
              lastRunNote: planRow.lastRunNote,
          }
        : null;

    const orders: LadderOrderDTO[] = orderRows.map((o) => ({
        id: o.id,
        cycle: o.cycle,
        levelIndex: o.levelIndex,
        status: o.status,
        limitPriceUsd: Number(o.limitPriceUsd),
        amountUsd: Number(o.amountUsd),
        solPlanned: Number(o.solPlanned),
        jupiterOrderKey: o.jupiterOrderKey,
        createdAt: o.createdAt.toISOString(),
        filledAt: o.filledAt ? o.filledAt.toISOString() : null,
        usdcSpent: n(o.usdcSpent),
        solReceived: n(o.solReceived),
        fillTx: o.fillTx,
        depositStatus: o.depositStatus,
        depositedSol: n(o.depositedSol),
        depositTx: o.depositTx,
        depositError: o.depositError,
    }));

    const filled = orders.filter((o) => o.status === "FILLED");
    const spentUsd = filled.reduce((s, o) => s + (o.usdcSpent ?? 0), 0);
    let levels: LadderLevel[] = [];
    if (plan && priceNow) {
        levels = computeLadder({
            anchor: plan.anchorPriceUsd,
            floor: plan.floorPriceUsd,
            stepPercent: plan.stepPercent,
            skew: plan.skew,
            budgetRemainingUsd: Math.max(0, plan.budgetUsd - spentUsd),
            priceNow,
            doneLevels: new Set(filled.filter((o) => o.cycle === plan.cycle).map((o) => o.levelIndex)),
        });
    }

    // Daily closes from (a bit before) the plan start, at least ~120 days, for the price chart.
    const starts = [Date.now() - 120 * 86400_000];
    if (planRow) starts.push(planRow.createdAt.getTime() - 30 * 86400_000);
    if (orders.length) starts.push(Math.min(...orders.map((o) => new Date(o.createdAt).getTime())) - 30 * 86400_000);
    const fromDay = new Date(Math.min(...starts)).toISOString().slice(0, 10);
    let daily: { day: string; close: number }[] = [];
    try {
        const h = await getPriceHistory("SOL", fromDay);
        if (!("error" in h)) {
            const src = h.sources.find((s) => s.candles.length > 0);
            if (src) daily = src.candles.map((c) => ({ day: c.day, close: c.close })).sort((a, b) => a.day.localeCompare(b.day));
        }
    } catch {
        daily = [];
    }

    return {
        plan,
        priceNow,
        usdcFree,
        daily,
        levels,
        orders,
        logs: logRows.map((l) => ({ id: l.id, level: l.level, message: l.message, createdAt: l.createdAt.toISOString() })),
        spentUsd,
        solBought: filled.reduce((s, o) => s + (o.solReceived ?? 0), 0),
        solDeposited: orders.reduce((s, o) => s + (o.depositedSol ?? 0), 0),
        lendConfigured: !!settings && settings.sweepLendVaultId != null && settings.sweepLendPositionId != null && !!process.env.SOLANA_SWEEP_DESTINATION,
        error: null,
    };
}

export interface LadderPlanInput {
    enabled: boolean;
    budgetUsd: number;
    floorPriceUsd: number;
    stepPercent: number;
    skew: number;
    reserveUsd: number;
    depositToLend: boolean;
}

function validate(i: LadderPlanInput) {
    if (!(i.budgetUsd >= 5)) throw new Error("Bugetul trebuie să fie de cel puțin $5.");
    if (!(i.floorPriceUsd > 0)) throw new Error("Prețul minim trebuie să fie pozitiv.");
    if (!(i.stepPercent >= 2 && i.stepPercent <= 50)) throw new Error("Pasul trebuie să fie între 2% și 50%.");
    if (!(i.skew >= 1 && i.skew <= 20)) throw new Error("Factorul de distribuție trebuie să fie între 1 și 20.");
    if (!(i.reserveUsd >= 0)) throw new Error("Rezerva nu poate fi negativă.");
}

/** Saves the plan; the grid is anchored to the current price the first time. Never places orders by itself. */
export async function saveLadderPlan(input: LadderPlanInput): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        validate(input);
        const existing = await db.solanaLadderPlan.findUnique({ where: { userId } });
        const data = {
            enabled: input.enabled,
            budgetUsd: input.budgetUsd,
            floorPriceUsd: input.floorPriceUsd,
            stepPercent: input.stepPercent,
            skew: input.skew,
            reserveUsd: input.reserveUsd,
            depositToLend: input.depositToLend,
        };
        if (existing) {
            const gridChanged = Number(existing.floorPriceUsd) !== input.floorPriceUsd || Number(existing.stepPercent) !== input.stepPercent || Number(existing.skew) !== input.skew;
            await db.solanaLadderPlan.update({ where: { userId }, data });
            await db.solanaLadderLog.create({ data: { userId, message: `Plan salvat (activ: ${input.enabled ? "da" : "nu"}, buget $${input.budgetUsd}, minim $${input.floorPriceUsd}, pas ${input.stepPercent}%, factor ${input.skew}).${gridChanged ? " Grila s-a schimbat — ordinele existente se recalculează la următoarea rulare." : ""}` } });
        } else {
            const price = await getSolPriceUsd();
            await db.solanaLadderPlan.create({ data: { userId, anchorPriceUsd: price, ...data } });
            await db.solanaLadderLog.create({ data: { userId, message: `Plan creat, ancorat la $${price.toFixed(2)}.` } });
        }
        revalidatePath("/solana/ladder");
        return { ok: true, message: "Salvat." };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

export async function runLadderNow(): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        const r = await runLadderForUser(userId, { origin: "manual" });
        revalidatePath("/solana/ladder");
        return { ok: r.ok, message: r.note };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

/** Stops the plan and cancels every resting order (USDC returns to the wallet). */
export async function stopLadder(): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        await db.solanaLadderPlan.updateMany({ where: { userId }, data: { enabled: false } });
        const r = await cancelAllLadderOrders(userId, "plan oprit");
        await db.solanaLadderLog.create({ data: { userId, message: `Plan oprit: ${r.cancelled} ordine anulate${r.failed ? `, ${r.failed} nu au putut fi anulate` : ""}.` } });
        revalidatePath("/solana/ladder");
        return { ok: r.failed === 0, message: `${r.cancelled} ordine anulate${r.failed ? `, ${r.failed} eșuate` : ""}.` };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

/** Rebuilds the grid from today's price: cancels resting orders, starts a new cycle. Filled history and spent budget are kept. */
export async function reanchorLadder(): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        const plan = await db.solanaLadderPlan.findUnique({ where: { userId } });
        if (!plan) throw new Error("Nu există plan.");
        const price = await getSolPriceUsd();
        const r = await cancelAllLadderOrders(userId, "re-ancorare");
        if (r.failed > 0) throw new Error(`${r.failed} ordine nu au putut fi anulate; nu schimb grila.`);
        await db.solanaLadderPlan.update({ where: { userId }, data: { anchorPriceUsd: price, cycle: { increment: 1 } } });
        await db.solanaLadderLog.create({ data: { userId, message: `Grilă re-ancorată la $${price.toFixed(2)} (ciclul ${plan.cycle + 1}).` } });
        revalidatePath("/solana/ladder");
        return { ok: true, message: `Ancorat la $${price.toFixed(2)}. Apasă „Rulează acum” ca să plasezi ordinele.` };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}
