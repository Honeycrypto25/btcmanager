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
import { buildGrid, buildZoneGrid, computeLadder, layoutZones, parseZones, validateZones, LADDER_ZONE_MIN_ORDER_USD, type LadderLevel, type LadderZone } from "@/lib/solana/ladder-levels";

const PLAN_COLORS = ["#60a5fa", "#a78bfa", "#f59e0b", "#f472b6", "#22d3ee", "#a3e635"];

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
    id: string;
    number: number;
    name: string;
    color: string;
    status: string; // "ACTIVE" | "CANCELLED"
    enabled: boolean;
    budgetUsd: number;
    floorPriceUsd: number;
    stepPercent: number;
    skew: number;
    anchorPriceUsd: number;
    cycle: number;
    reserveUsd: number;
    depositToLend: boolean;
    createdAt: string;
    lastRunAt: string | null;
    lastRunStatus: string | null;
    lastRunNote: string | null;
    gridLevels: number; // number of levels in the plan's grid
    zones: LadderZone[] | null; // price zones (zone mode); null = the usual grid
}

export interface LadderOrderDTO {
    id: string;
    planId: string | null;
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

export interface LadderPlanView {
    plan: LadderPlanDTO;
    levels: LadderLevel[];
    spentUsd: number;
    solBought: number;
    solDeposited: number;
    openOrders: number;
}

export interface LadderPageData {
    plans: LadderPlanView[];
    priceNow: number | null;
    usdcFree: number | null;
    orders: LadderOrderDTO[];
    logs: { id: string; level: string; message: string; createdAt: string }[];
    /** Latest sync (GitHub trigger, every 30 min) and daily-cron runs. */
    runs: { id: string; kind: "SYNC" | "DAILY" | "BOTS"; status: string; message: string | null; at: string }[];
    spentUsd: number;
    solBought: number;
    solDeposited: number;
    lendConfigured: boolean;
    /** Daily closes (UTC) for the price chart. */
    daily: { day: string; close: number }[];
    /** True when the price could not be read while the page was built (levels are then drawn from each plan's reference price). */
    priceMissing: boolean;
    error: string | null;
}

const n = (d: unknown) => (d === null || d === undefined ? null : Number(d));

/** Live SOL price for the page's refresh (polled every minute while the page is open). */
export async function getLadderPrice(): Promise<number | null> {
    await requireSectionAccess("solana");
    return getSolPriceUsd().catch(() => null);
}

export async function getLadderPageData(): Promise<LadderPageData> {
    await requireSectionAccess("solana");
    const userId = await userIdOf();
    const [planRows, orderRows, logRows, runRows, settings] = await Promise.all([
        db.solanaLadderPlan.findMany({ where: { userId }, orderBy: { number: "asc" } }),
        db.solanaLadderOrder.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 500 }),
        db.solanaLadderLog.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 150 }),
        db.botRun.findMany({ where: { userId, bot: { in: ["LADDER_SYNC", "LADDER_DAILY", "ORDERS_SYNC"] } }, orderBy: { runAt: "desc" }, take: 100 }),
        db.solanaSettings.findUnique({ where: { userId } }),
    ]);
    const [priceNow, usdcFree] = await Promise.all([
        getSolPriceUsd().catch(() => null),
        settings ? getUsdcBalance(settings.walletAddress).catch(() => null) : Promise.resolve(null),
    ]);

    const firstPlanId = planRows[0]?.id ?? null;
    const orders: LadderOrderDTO[] = orderRows.map((o) => ({
        id: o.id,
        planId: o.planId ?? firstPlanId, // rows from before multi-plan belong to the first plan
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

    const plans: LadderPlanView[] = planRows.map((p) => {
        const zones = parseZones(p.zones);
        const dto: LadderPlanDTO = {
            id: p.id,
            number: p.number,
            name: p.name,
            color: p.color,
            status: p.status,
            enabled: p.enabled,
            budgetUsd: Number(p.budgetUsd),
            floorPriceUsd: Number(p.floorPriceUsd),
            stepPercent: Number(p.stepPercent),
            skew: Number(p.skew),
            anchorPriceUsd: Number(p.anchorPriceUsd),
            cycle: p.cycle,
            reserveUsd: Number(p.reserveUsd),
            depositToLend: p.depositToLend,
            createdAt: p.createdAt.toISOString(),
            lastRunAt: p.lastRunAt ? p.lastRunAt.toISOString() : null,
            lastRunStatus: p.lastRunStatus,
            lastRunNote: p.lastRunNote,
            zones,
            gridLevels: zones ? buildZoneGrid(zones, Number(p.stepPercent)).length : buildGrid(Number(p.anchorPriceUsd), Number(p.floorPriceUsd), Number(p.stepPercent), Number(p.skew)).length,
        };
        const mine = orders.filter((o) => o.planId === p.id);
        const filled = mine.filter((o) => o.status === "FILLED");
        const spentUsd = filled.reduce((s, o) => s + (o.usdcSpent ?? 0), 0);
        // The levels (table rows and chart lines) must not vanish just because the price API failed for a moment:
        // without a live price they are drawn from the plan's own reference price instead.
        const levelsPrice = priceNow ?? dto.anchorPriceUsd;
        const levels =
            levelsPrice > 0 && p.status === "ACTIVE"
                ? computeLadder({
                      anchor: dto.anchorPriceUsd,
                      floor: dto.floorPriceUsd,
                      stepPercent: dto.stepPercent,
                      skew: dto.skew,
                      zones: dto.zones,
                      budgetRemainingUsd: Math.max(0, dto.budgetUsd - spentUsd),
                      priceNow: levelsPrice,
                      doneLevels: new Set<number>(filled.filter((o) => o.cycle === p.cycle).map((o) => o.levelIndex)),
                  })
                : [];
        return {
            plan: dto,
            levels,
            spentUsd,
            solBought: filled.reduce((s, o) => s + (o.solReceived ?? 0), 0),
            solDeposited: mine.reduce((s, o) => s + (o.depositedSol ?? 0), 0),
            openOrders: mine.filter((o) => o.status === "PLACED").length,
        };
    });

    // Daily closes from (a bit before) the first plan, at least ~120 days, for the price chart.
    const starts = [Date.now() - 120 * 86400_000];
    if (planRows.length) starts.push(Math.min(...planRows.map((p) => p.createdAt.getTime())) - 30 * 86400_000);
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
        plans,
        priceNow,
        usdcFree,
        orders,
        daily,
        runs: runRows.map((r) => ({ id: r.id, kind: r.bot === "LADDER_DAILY" ? ("DAILY" as const) : r.bot === "ORDERS_SYNC" ? ("BOTS" as const) : ("SYNC" as const), status: r.status, message: r.message, at: r.runAt.toISOString() })),
        logs: logRows.map((l) => ({ id: l.id, level: l.level, message: l.message, createdAt: l.createdAt.toISOString() })),
        spentUsd: plans.reduce((s, p) => s + p.spentUsd, 0),
        solBought: plans.reduce((s, p) => s + p.solBought, 0),
        solDeposited: plans.reduce((s, p) => s + p.solDeposited, 0),
        lendConfigured: !!settings && settings.sweepLendVaultId != null && settings.sweepLendPositionId != null && !!process.env.SOLANA_SWEEP_DESTINATION,
        priceMissing: priceNow === null,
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

/**
 * Saves a plan's settings. With planId = null it creates "Plan 1" (only when there is no plan yet), anchored to
 * the current price. Never places orders by itself.
 */
export async function saveLadderPlan(planId: string | null, input: LadderPlanInput): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        validate(input);
        const data = {
            enabled: input.enabled,
            budgetUsd: input.budgetUsd,
            floorPriceUsd: input.floorPriceUsd,
            stepPercent: input.stepPercent,
            skew: input.skew,
            reserveUsd: input.reserveUsd,
            depositToLend: input.depositToLend,
        };
        if (planId) {
            const existing = await db.solanaLadderPlan.findFirst({ where: { id: planId, userId } });
            if (!existing) throw new Error("Planul nu există.");
            if (existing.status === "CANCELLED") throw new Error("Planul e anulat; nu mai poate fi modificat.");
            // A plan with price zones keeps its zones and the step they were built with; only budget, reserve and the switches change.
            if (parseZones(existing.zones)) {
                data.floorPriceUsd = Number(existing.floorPriceUsd);
                data.stepPercent = Number(existing.stepPercent);
                data.skew = Number(existing.skew);
            }
            const gridChanged = Number(existing.floorPriceUsd) !== data.floorPriceUsd || Number(existing.stepPercent) !== data.stepPercent || Number(existing.skew) !== data.skew;
            await db.solanaLadderPlan.update({ where: { id: planId }, data });
            await db.solanaLadderLog.create({ data: { userId, message: `[${existing.name}] Setări salvate (activ: ${input.enabled ? "da" : "nu"}, buget $${input.budgetUsd}, minim $${data.floorPriceUsd}, pas ${data.stepPercent}%, factor ${data.skew}).${gridChanged ? " Grila s-a schimbat — ordinele existente se recalculează la următoarea rulare." : ""}` } });
        } else {
            const count = await db.solanaLadderPlan.count({ where: { userId } });
            if (count > 0) throw new Error("Există deja un plan; folosește „Adaugă bani” pentru un plan nou.");
            const price = await getSolPriceUsd();
            await db.solanaLadderPlan.create({ data: { userId, number: 1, name: "Plan 1", color: PLAN_COLORS[0], anchorPriceUsd: price, ...data } });
            await db.solanaLadderLog.create({ data: { userId, message: `[Plan 1] Creat, ancorat la $${price.toFixed(2)}.` } });
        }
        revalidatePath("/solana/ladder");
        return { ok: true, message: "Salvat." };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

/**
 * "Adaugă bani": creates the next plan (Plan 2, 3, ...) anchored to the CURRENT price, with the first active plan's
 * step / minimum / factor, so its levels interleave with the existing ones. Starts active and places its orders now.
 */
export async function addLadderPlan(input: { budgetUsd: number; zones?: LadderZone[] }): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        if (!(input.budgetUsd >= 5)) throw new Error("Bugetul trebuie să fie de cel puțin $5.");
        const plans = await db.solanaLadderPlan.findMany({ where: { userId }, orderBy: { number: "asc" } });
        // The step (and the other settings) come from the first active GRID plan, so a zone plan never becomes the template.
        const base = plans.find((p) => p.status === "ACTIVE" && !parseZones(p.zones)) ?? plans.find((p) => !parseZones(p.zones)) ?? plans[0];
        if (!base) throw new Error("Creează întâi Planul 1.");
        let zones: LadderZone[] | null = null;
        if (input.zones) {
            const err = validateZones(input.zones, Number(base.stepPercent));
            if (err) throw new Error(err);
            // Only top / bottom / percent are taken from the form; how many levels each zone gets is decided here, from the budget.
            const typed = [...input.zones].map((z) => ({ topUsd: Number(z.topUsd), bottomUsd: Number(z.bottomUsd), percent: Number(z.percent) }));
            zones = layoutZones(typed, Number(base.stepPercent), input.budgetUsd);
        }
        const price = await getSolPriceUsd();
        if (zones) {
            const placeable = computeLadder({ anchor: price, floor: Math.min(...zones.map((z) => z.bottomUsd)), stepPercent: Number(base.stepPercent), skew: 1, budgetRemainingUsd: input.budgetUsd, priceNow: price, doneLevels: new Set<number>(), zones }).filter((l) => l.amountUsd > 0);
            if (placeable.length === 0) throw new Error(`Cu bugetul și intervalele alese nu iese niciun ordin de cel puțin $${LADDER_ZONE_MIN_ORDER_USD} (sau toate intervalele sunt peste prețul curent).`);
        }
        const number = Math.max(...plans.map((p) => p.number)) + 1;
        const name = `Plan ${number}`;
        await db.solanaLadderPlan.create({
            data: {
                userId,
                number,
                name,
                color: PLAN_COLORS[(number - 1) % PLAN_COLORS.length],
                enabled: true,
                budgetUsd: input.budgetUsd,
                floorPriceUsd: zones ? Math.min(...zones.map((z) => z.bottomUsd)) : base.floorPriceUsd,
                stepPercent: base.stepPercent,
                skew: base.skew,
                reserveUsd: base.reserveUsd,
                depositToLend: base.depositToLend,
                anchorPriceUsd: price,
                // plain objects (not the LadderZone interface) so Prisma accepts them as JSON
                ...(zones ? { zones: zones.map((z) => ({ topUsd: z.topUsd, bottomUsd: z.bottomUsd, percent: z.percent, levels: z.levels ?? 0 })) } : {}),
            },
        });
        const zoneTxt = zones ? ` Intervale: ${zones.map((z) => `$${z.topUsd}–$${z.bottomUsd} ${z.percent}% (${z.levels ?? 0} ordine)`).join(", ")}, pas maxim ${Number(base.stepPercent)}%, minim $${LADDER_ZONE_MIN_ORDER_USD} pe ordin.` : "";
        await db.solanaLadderLog.create({ data: { userId, message: `[${name}] Creat: buget $${input.budgetUsd}, ancorat la prețul curent $${price.toFixed(2)}.${zoneTxt}` } });
        const r = await runLadderForUser(userId, { origin: "manual" });
        revalidatePath("/solana/ladder");
        return { ok: r.ok, message: `${name} creat. ${r.note}` };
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

/**
 * Cancels a plan for good: stops it and cancels its resting orders (the USDC returns to the wallet). Executed
 * purchases and their collateral deposits are kept. `confirmName` must equal the plan's name (second safety step).
 */
export async function cancelLadderPlan(planId: string, confirmName: string): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        const plan = await db.solanaLadderPlan.findFirst({ where: { id: planId, userId } });
        if (!plan) throw new Error("Planul nu există.");
        if (plan.status === "CANCELLED") throw new Error("Planul e deja anulat.");
        if (confirmName.trim().toLowerCase() !== plan.name.toLowerCase()) throw new Error(`Confirmarea nu corespunde: scrie exact „${plan.name}”.`);
        await db.solanaLadderPlan.update({ where: { id: planId }, data: { enabled: false } });
        const r = await cancelAllLadderOrders(userId, "plan anulat", planId);
        if (r.failed === 0) await db.solanaLadderPlan.update({ where: { id: planId }, data: { status: "CANCELLED" } });
        await db.solanaLadderLog.create({ data: { userId, message: `[${plan.name}] ${r.failed === 0 ? "Plan anulat" : "Anulare parțială"}: ${r.cancelled} ordine anulate${r.failed ? `, ${r.failed} nu au putut fi anulate (planul rămâne oprit; încearcă din nou)` : ""}.` } });
        revalidatePath("/solana/ladder");
        return { ok: r.failed === 0, message: `${r.cancelled} ordine anulate${r.failed ? `, ${r.failed} eșuate — apasă din nou` : ""}.` };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}

/** Rebuilds one plan's grid from today's price: cancels its resting orders, starts a new cycle. History and spent budget are kept. */
export async function reanchorLadder(planId: string): Promise<{ ok: boolean; message: string }> {
    try {
        const userId = await adminUserId();
        const plan = await db.solanaLadderPlan.findFirst({ where: { id: planId, userId } });
        if (!plan) throw new Error("Planul nu există.");
        if (plan.status === "CANCELLED") throw new Error("Planul e anulat.");
        if (parseZones(plan.zones)) throw new Error("Planul pe intervale are nivelurile fixe (nu folosește ancora); nu se re-ancorează.");
        const price = await getSolPriceUsd();
        const r = await cancelAllLadderOrders(userId, "re-ancorare", planId);
        if (r.failed > 0) throw new Error(`${r.failed} ordine nu au putut fi anulate; nu schimb grila.`);
        await db.solanaLadderPlan.update({ where: { id: planId }, data: { anchorPriceUsd: price, cycle: { increment: 1 } } });
        await db.solanaLadderLog.create({ data: { userId, message: `[${plan.name}] Grilă re-ancorată la $${price.toFixed(2)} (ciclul ${plan.cycle + 1}).` } });
        revalidatePath("/solana/ladder");
        return { ok: true, message: `Ancorat la $${price.toFixed(2)}. Apasă „Rulează acum” ca să plasezi ordinele.` };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
}
