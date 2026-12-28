import type { OrdersSyncTrigger } from "@/lib/orders-sync";
import "server-only";
import { Connection, type PublicKey } from "@solana/web3.js";
import { db } from "@/lib/db";
import { loadBotKeypair, getRpcUrl, getUsdcBalance } from "./wallet";
import { cancelTriggerV1Order, createTriggerBuyOrder, getActiveTriggerOrders, getHistoricalTriggerOrder, getSolPriceUsd } from "./jupiter";
import { SOL_DECIMALS, SOL_MINT, USDC_DECIMALS, USDC_MINT } from "./constants";
import { listSweepLendPositions, prepareLendDeposit, sendPreparedDeposit } from "./lend-deposit";
import { computeLadder, LADDER_MIN_ORDER_USD, parseZones } from "./ladder-levels";
import { sendLadderAlert } from "@/lib/email/ladder-alert";

/**
 * Solana "ladder": progressive limit buys on the way down; every fill is deposited as collateral into the same
 * Jupiter Lend position the monthly sweep uses. Several plans (Plan 1, Plan 2, ...) can run side by side, each
 * with its own anchor price, grid and budget. Runs from the daily Solana cron, a frequent light sync and on demand
 * from the page. Never throws: every outcome is written to SolanaLadderLog.
 */

const toRaw = (amount: number, decimals: number) => Math.round(amount * 10 ** decimals).toString();
const fromRaw = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
const MAX_OPS_PER_RUN = 30; // place/cancel calls per run (all plans together), to stay inside the time limit
const KEEP_TOLERANCE = 0.15; // an order whose amount is within 15% of the new target is left alone
// SOL that always stays untouched in the bot wallet for network fees and account rent (LADDER_MIN_SOL_RESERVE overrides).
const MIN_SOL_FOR_FEES = Number(process.env.LADDER_MIN_SOL_RESERVE) > 0 ? Number(process.env.LADDER_MIN_SOL_RESERVE) : 0.2;
const ALERT_AFTER_ATTEMPTS = 3; // a deposit that failed this many times in a row sends an email
const MIN_DEPOSIT_SOL = 0.1; // deposits are rounded DOWN to 1 decimal

async function log(userId: string, level: "info" | "warn" | "error", message: string, planName?: string) {
    await db.solanaLadderLog.create({ data: { userId, level, message: planName ? `[${planName}] ${message}` : message } }).catch(() => undefined);
}

export interface LadderRunResult {
    ok: boolean;
    note: string;
}

type Plan = NonNullable<Awaited<ReturnType<typeof db.solanaLadderPlan.findFirst>>>;

/** Orders created before multi-plan have no planId: they belong to the user's first plan. */
async function backfillPlanIds(userId: string) {
    const first = await db.solanaLadderPlan.findFirst({ where: { userId }, orderBy: { number: "asc" } });
    if (first) await db.solanaLadderOrder.updateMany({ where: { userId, planId: null }, data: { planId: first.id } });
}

async function reconcile(userId: string, plan: Plan, wallet: string): Promise<{ filled: number; cancelled: number }> {
    const open = await db.solanaLadderOrder.findMany({ where: { userId, planId: plan.id, status: "PLACED" } });
    const out = { filled: 0, cancelled: 0 };
    if (open.length === 0) return out;
    const active = await getActiveTriggerOrders(wallet, { source: "Plan pe scădere" });
    const now = new Date();
    for (const o of open) {
        if (active.has(o.jupiterOrderKey)) {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } });
            continue;
        }
        const order = await getHistoricalTriggerOrder(wallet, o.jupiterOrderKey, "Plan pe scădere");
        if (!order) {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } }); // not in history yet — look again next run
            continue;
        }
        if (order.status === "Completed") {
            const trades = order.trades ?? [];
            const usdcSpent = trades.length ? trades.reduce((s, t) => s + fromRaw(t.rawInputAmount, USDC_DECIMALS), 0) : fromRaw(order.rawMakingAmount, USDC_DECIMALS);
            const solAcquired = trades.length ? trades.reduce((s, t) => s + fromRaw(t.rawOutputAmount, SOL_DECIMALS), 0) : fromRaw(order.rawTakingAmount, SOL_DECIMALS);
            const feeSol = trades.reduce((s, t) => s + (t.feeMint === SOL_MINT ? fromRaw(t.rawFeeAmount, SOL_DECIMALS) : 0), 0);
            const solNet = Math.max(0, solAcquired - feeSol);
            if (!(solNet > 0) || !(usdcSpent > 0)) {
                await log(userId, "warn", `Nivel ${o.levelIndex}: executat, dar sumele nu au putut fi citite — verifică manual (${o.jupiterOrderKey}).`, plan.name);
                await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } });
                continue;
            }
            const claimed = await db.solanaLadderOrder.updateMany({
                where: { id: o.id, status: "PLACED" },
                data: {
                    status: "FILLED",
                    filledAt: trades.length && trades[trades.length - 1].confirmedAt ? new Date(trades[trades.length - 1].confirmedAt) : now,
                    lastCheckedAt: now,
                    usdcSpent,
                    solReceived: solNet,
                    fillTx: trades[0]?.txId ?? null,
                    depositStatus: plan.depositToLend ? "PENDING" : "NONE",
                },
            });
            if (claimed.count === 1) {
                out.filled++;
                await log(userId, "info", `Nivel ${o.levelIndex} executat: $${usdcSpent.toFixed(2)} → ${solNet.toFixed(4)} SOL la ~$${(usdcSpent / solNet).toFixed(2)}.`, plan.name);
            }
        } else if (order.status === "Cancelled") {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: now, lastCheckedAt: now } });
            out.cancelled++;
            await log(userId, "warn", `Nivel ${o.levelIndex}: ordinul a fost anulat la Jupiter (nu de plan).`, plan.name);
        } else {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } });
        }
    }
    return out;
}

/**
 * Deposits all filled-but-not-yet-deposited SOL (of every plan) into the Lend position, rounded DOWN to 1 decimal,
 * with retries. Only SOL bought by the plans is ever deposited; the rounding remainder stays in the wallet.
 */
async function depositPending(userId: string, wallet: string): Promise<string | null> {
    // A claim older than 15 minutes means a run died mid-deposit: release it so it can be retried.
    await db.solanaLadderOrder.updateMany({
        where: { userId, status: "FILLED", depositStatus: { startsWith: "DEPOSITING" }, lastCheckedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
        data: { depositStatus: "FAILED" },
    });
    const candidates = await db.solanaLadderOrder.findMany({ where: { userId, status: "FILLED", depositStatus: { in: ["PENDING", "FAILED"] } } });
    if (candidates.length === 0) return null;
    const candidateTotal = candidates.reduce((s, o) => s + Number(o.solReceived ?? 0), 0);
    // Below the minimum: wait for more fills (not an error, and silent so the frequent sync does not spam the log).
    if (Math.floor(candidateTotal * 10 + 1e-9) / 10 < MIN_DEPOSIT_SOL) return null;

    // Claim atomically so two runs (daily cron, frequent sync, manual click) can never deposit the same SOL twice.
    const token = `DEPOSITING:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    await db.solanaLadderOrder.updateMany({
        where: { id: { in: candidates.map((c) => c.id) }, status: "FILLED", depositStatus: { in: ["PENDING", "FAILED"] } },
        data: { depositStatus: token, lastCheckedAt: new Date() },
    });
    const pending = await db.solanaLadderOrder.findMany({ where: { userId, status: "FILLED", depositStatus: token } });
    if (pending.length === 0) return null; // another run took them
    const total = pending.reduce((s, o) => s + Number(o.solReceived ?? 0), 0);
    const amount = Math.floor(total * 10 + 1e-9) / 10;
    if (amount < MIN_DEPOSIT_SOL) {
        await db.solanaLadderOrder.updateMany({ where: { id: { in: pending.map((p) => p.id) }, depositStatus: token }, data: { depositStatus: "PENDING" } });
        return null;
    }

    const fail = async (message: string) => {
        await db.solanaLadderOrder.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { depositStatus: "FAILED", depositError: message.slice(0, 500), depositAttempts: { increment: 1 } } });
        await log(userId, "error", `Depunerea în colateral a eșuat (SOL-ul rămâne în portofel, se reîncearcă): ${message}`);
        const worst = await db.solanaLadderOrder.findMany({ where: { id: { in: pending.map((p) => p.id) } }, select: { depositAttempts: true } });
        const attempts = Math.max(0, ...worst.map((w) => w.depositAttempts));
        if (attempts >= ALERT_AFTER_ATTEMPTS) {
            await sendLadderAlert(userId, "DEPOSIT_FAILING", `Depunerea în colateral eșuează (${attempts} încercări) — ${amount} SOL`, [
                `Botul a cumpărat ${total.toFixed(4)} SOL din ordinele executate, dar depunerea în colateral nu reușește.`,
                `Ultima eroare: ${message}`,
                `SOL-ul e în siguranță în portofelul botului și se reîncearcă la fiecare sincronizare. Poți apăsa „Rulează acum” la un plan din pagina Plan de cumpărare.`,
            ]);
        }
        return message;
    };

    const settings = await db.solanaSettings.findUnique({ where: { userId } });
    const owner = process.env.SOLANA_SWEEP_DESTINATION?.trim();
    if (!settings || settings.sweepLendVaultId == null || settings.sweepLendPositionId == null) return fail("Nu e aleasă poziția Lend în setările Solana (aceeași ca la retragerea lunară).");
    if (!owner) return fail("SOLANA_SWEEP_DESTINATION lipsește în Vercel.");
    const vaultId = settings.sweepLendVaultId;
    const positionId = settings.sweepLendPositionId;

    const keypair = await loadBotKeypair();
    if (keypair.publicKey.toBase58() !== wallet) return fail("Cheia botului nu corespunde portofelului din setări.");
    const connection = new Connection(getRpcUrl(), "confirmed");
    const balanceSol = Number(await connection.getBalance(keypair.publicKey, "confirmed")) / 1e9;
    if (balanceSol < amount + MIN_SOL_FOR_FEES) {
        await sendLadderAlert(userId, "LOW_SOL", `SOL sub rezervă în portofelul botului (${balanceSol.toFixed(3)} SOL)`, [
            `Portofelul botului are ${balanceSol.toFixed(4)} SOL. Pentru a depune ${amount} SOL în colateral trebuie să rămână și rezerva de ${MIN_SOL_FOR_FEES} SOL pentru taxe, adică ${(amount + MIN_SOL_FOR_FEES).toFixed(2)} SOL în total.`,
            `Depunerea e amânată până alimentezi portofelul cu SOL pentru taxe (SOL-ul cumpărat de ordine nu se pierde).`,
        ]);
        return fail(`SOL insuficient în portofel: ${balanceSol.toFixed(4)} (trebuie ${amount} + ${MIN_SOL_FOR_FEES} rezervă pentru taxe).`);
    }

    const { positions, error } = await listSweepLendPositions(owner);
    if (error) return fail(`Nu pot citi pozițiile Lend: ${error}`);
    if (!positions.some((p) => p.id === positionId && p.vaultId === vaultId)) return fail(`Poziția #${positionId} nu mai e deschisă sau nu are SOL ca și colateral.`);

    const planIds = [...new Set(pending.map((p) => p.planId).filter((x): x is string => !!x))];
    const planRows = planIds.length ? await db.solanaLadderPlan.findMany({ where: { id: { in: planIds } } }) : [];
    const planName = (id: string | null) => planRows.find((p) => p.id === id)?.name ?? "Plan 1";

    let lastErr = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const prepared = await prepareLendDeposit(connection, keypair, { owner, vaultId, positionId, lamports: BigInt(Math.round(amount * 1e9)) });
            if (!prepared.simulation.ok) {
                lastErr = `simulare eșuată: ${prepared.simulation.error}`;
            } else {
                const signature = await sendPreparedDeposit(connection, prepared, "Depunere ladder în împrumut");
                const now = new Date();
                for (const o of pending) {
                    const share = (amount * Number(o.solReceived ?? 0)) / total;
                    await db.solanaLadderOrder.update({ where: { id: o.id }, data: { depositStatus: "DONE", depositTx: signature, depositedSol: share, depositedAt: now, depositError: null, depositAttempts: { increment: 1 } } });
                }
                const sources = pending.map((o) => `${planName(o.planId)} nivel ${o.levelIndex} ($${Number(o.limitPriceUsd).toFixed(2)}): ${Number(o.solReceived ?? 0).toFixed(4)} SOL`).join("; ");
                await log(userId, "info", `✔ DEPUNERE ÎN COLATERAL: ${amount} SOL în poziția #${positionId}, din execuțiile planurilor (${sources}). https://solscan.io/tx/${signature}${total - amount > 1e-6 ? ` (rămân ${(total - amount).toFixed(4)} SOL în portofel, sub rotunjirea la 1 zecimală)` : ""}`);
                return null;
            }
        } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
        }
        if (attempt < 3) await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
    return fail(lastErr || "eroare necunoscută");
}

async function cancelPlaced(userId: string, orderId: string, keypair: Awaited<ReturnType<typeof loadBotKeypair>>, reason: string, planName?: string): Promise<boolean> {
    const o = await db.solanaLadderOrder.findUnique({ where: { id: orderId } });
    if (!o || o.status !== "PLACED") return false;
    try {
        await cancelTriggerV1Order({ keypair, orderKey: o.jupiterOrderKey });
    } catch (e) {
        const active = await getActiveTriggerOrders(keypair.publicKey.toBase58(), { source: "Plan pe scădere (anulare)", fresh: true }).catch(() => null);
        if (active && !active.has(o.jupiterOrderKey)) {
            await log(userId, "warn", `Nivel ${o.levelIndex}: ordinul nu mai e activ la Jupiter (probabil executat) — îl lămuresc la următoarea sincronizare.`, planName);
            return false;
        }
        await log(userId, "error", `Nivel ${o.levelIndex}: anularea a eșuat: ${e instanceof Error ? e.message : String(e)}`, planName);
        return false;
    }
    await db.solanaLadderOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    await log(userId, "info", `Nivel ${o.levelIndex} ($${Number(o.limitPriceUsd).toFixed(2)}): ordin anulat — ${reason}.`, planName);
    return true;
}

/** Cancels every resting order of one plan (or of all plans when planId is omitted). */
export async function cancelAllLadderOrders(userId: string, reason: string, planId?: string): Promise<{ cancelled: number; failed: number }> {
    await backfillPlanIds(userId);
    const keypair = await loadBotKeypair();
    const placed = await db.solanaLadderOrder.findMany({ where: { userId, status: "PLACED", ...(planId ? { planId } : {}) } });
    const names = new Map((await db.solanaLadderPlan.findMany({ where: { userId } })).map((p) => [p.id, p.name]));
    let cancelled = 0;
    let failed = 0;
    for (const o of placed) {
        if (await cancelPlaced(userId, o.id, keypair, reason, o.planId ? names.get(o.planId) : undefined)) cancelled++;
        else failed++;
    }
    return { cancelled, failed };
}

async function rebuild(userId: string, plan: Plan, wallet: string, opsBudget: { left: number }): Promise<string> {
    const keypair = await loadBotKeypair();
    const priceNow = await getSolPriceUsd();
    const filledAll = await db.solanaLadderOrder.findMany({ where: { userId, planId: plan.id, status: "FILLED" }, select: { cycle: true, levelIndex: true, usdcSpent: true } });
    const spent = filledAll.reduce((s, o) => s + Number(o.usdcSpent ?? 0), 0);
    const done = new Set<number>(filledAll.filter((o) => o.cycle === plan.cycle).map((o) => o.levelIndex));
    const budgetRemaining = Math.max(0, Number(plan.budgetUsd) - spent);

    const placed = await db.solanaLadderOrder.findMany({ where: { userId, planId: plan.id, status: "PLACED", cycle: plan.cycle } });
    const placedTotal = placed.reduce((s, o) => s + Number(o.amountUsd), 0);
    const free = await getUsdcBalance(wallet);
    const spendable = Math.min(budgetRemaining, Math.max(0, free + placedTotal - Number(plan.reserveUsd)));

    const levels = computeLadder({
        anchor: Number(plan.anchorPriceUsd),
        floor: Number(plan.floorPriceUsd),
        stepPercent: Number(plan.stepPercent),
        skew: Number(plan.skew),
        budgetRemainingUsd: spendable,
        priceNow,
        doneLevels: done,
        zones: parseZones(plan.zones),
    });

    const byLevel = new Map(placed.map((o) => [o.levelIndex, o]));
    // 1) cancel what is no longer valid or whose amount changed too much (frees USDC first)
    for (const o of placed) {
        const lv = levels.find((l) => l.index === o.levelIndex);
        const target = lv && lv.eligible ? lv.amountUsd : 0;
        const cur = Number(o.amountUsd);
        const keep = target >= LADDER_MIN_ORDER_USD && Math.abs(target - cur) / cur <= KEEP_TOLERANCE;
        if (keep) continue;
        if (opsBudget.left <= 0) break;
        const reason = target >= LADDER_MIN_ORDER_USD ? `suma s-a recalculat ($${cur.toFixed(2)} → $${target.toFixed(2)})` : "nivelul nu mai e valid";
        if (await cancelPlaced(userId, o.id, keypair, reason, plan.name)) byLevel.delete(o.levelIndex);
        opsBudget.left--;
    }

    // 2) place missing orders
    let placedNow = 0;
    const skipped: string[] = [];
    for (const lv of levels) {
        if (!lv.eligible || lv.amountUsd < LADDER_MIN_ORDER_USD) continue;
        if (byLevel.has(lv.index)) continue;
        if (opsBudget.left <= 0) {
            skipped.push(`nivel ${lv.index}`);
            continue;
        }
        const freeNow = await getUsdcBalance(wallet);
        if (freeNow - Number(plan.reserveUsd) < lv.amountUsd) {
            skipped.push(`nivel ${lv.index} (USDC insuficient)`);
            continue;
        }
        try {
            const solPlanned = lv.amountUsd / lv.price;
            const { orderKey, txSignature } = await createTriggerBuyOrder({
                keypair,
                usdcMint: USDC_MINT,
                solMint: SOL_MINT,
                makingAmountRaw: toRaw(lv.amountUsd, USDC_DECIMALS),
                takingAmountRaw: toRaw(solPlanned, SOL_DECIMALS),
            });
            await db.solanaLadderOrder.create({
                data: { userId, planId: plan.id, cycle: plan.cycle, levelIndex: lv.index, limitPriceUsd: lv.price, amountUsd: lv.amountUsd, solPlanned, jupiterOrderKey: orderKey, txSignature },
            });
            placedNow++;
            await log(userId, "info", `Nivel ${lv.index}: ordin plasat $${lv.amountUsd.toFixed(2)} la $${lv.price.toFixed(2)} (~${solPlanned.toFixed(3)} SOL).`, plan.name);
        } catch (e) {
            await log(userId, "error", `Nivel ${lv.index}: plasarea a eșuat: ${e instanceof Error ? e.message : String(e)}`, plan.name);
        }
        opsBudget.left--;
    }
    const openCount = await db.solanaLadderOrder.count({ where: { userId, planId: plan.id, status: "PLACED" } });
    return `SOL $${priceNow.toFixed(2)} · ordine active ${openCount} · plasate acum ${placedNow} · rămas din buget $${budgetRemaining.toFixed(2)}${skipped.length ? ` · amânate: ${skipped.join(", ")}` : ""}`;
}

export async function runLadderForUser(userId: string, opts: { origin?: "auto" | "manual" } = {}): Promise<LadderRunResult> {
    const plans = await db.solanaLadderPlan.findMany({ where: { userId }, orderBy: { number: "asc" } });
    if (plans.length === 0) return { ok: true, note: "Nu există plan." };
    const stamp = async (plan: Plan, ok: boolean, note: string) => {
        await db.solanaLadderPlan.update({ where: { id: plan.id }, data: { lastRunAt: new Date(), lastRunStatus: ok ? "ok" : "error", lastRunNote: note } }).catch(() => undefined);
    };
    const stampAll = async (ok: boolean, note: string) => {
        for (const p of plans) await stamp(p, ok, note);
        return { ok, note };
    };
    try {
        const settings = await db.solanaSettings.findUnique({ where: { userId } });
        if (!settings) return await stampAll(false, "Salvează întâi setările botului Solana.");
        const keypair = await loadBotKeypair();
        if (keypair.publicKey.toBase58() !== settings.walletAddress) return await stampAll(false, "Cheia botului nu corespunde portofelului din setări.");
        const wallet = settings.walletAddress;
        await backfillPlanIds(userId);

        const notes: string[] = [];
        for (const plan of plans) {
            const rec = await reconcile(userId, plan, wallet);
            notes.push(`${plan.name}: ${rec.filled} executate, ${rec.cancelled} anulate extern`);
        }
        const depErr = plans.some((p) => p.depositToLend) ? await depositPending(userId, wallet) : null;

        const opsBudget = { left: MAX_OPS_PER_RUN };
        const results: { plan: Plan; note: string }[] = [];
        for (const plan of plans) {
            const active = plan.enabled && plan.status === "ACTIVE";
            const base = `${opts.origin === "manual" ? "Manual" : "Automat"}: ${notes[plans.indexOf(plan)]}.`;
            if (active) {
                try {
                    results.push({ plan, note: `${base} ${await rebuild(userId, plan, wallet, opsBudget)}` });
                } catch (e) {
                    const msg = e instanceof Error ? e.message : String(e);
                    await log(userId, "error", `Rulare eșuată: ${msg}`, plan.name);
                    results.push({ plan, note: `${base} EROARE: ${msg}` });
                }
            } else {
                results.push({ plan, note: `${base} ${plan.status === "CANCELLED" ? "Plan anulat." : "Plan oprit"} — nu plasez ordine noi.` });
            }
        }
        let ok = true;
        for (const r of results) {
            const failed = r.note.includes("EROARE") || !!depErr;
            if (failed) ok = false;
            await stamp(r.plan, !failed, depErr ? `${r.note} · depunere: ${depErr}` : r.note);
        }
        return { ok, note: results.map((r) => `${r.plan.name}: ${r.note}`).join("\n") };
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await log(userId, "error", `Rulare eșuată: ${msg}`);
        return await stampAll(false, msg);
    }
}

/**
 * Light sync for a frequent external trigger (GitHub Actions): settles executed orders and deposits their SOL as
 * collateral. It never places or cancels orders and writes no log when there is nothing to do.
 */
/** Run history shown on the ladder page ("Rulări"): one BotRun row per sync / daily run. Best-effort, never throws. */
export const LADDER_RUN_BOTS = ["LADDER_SYNC", "LADDER_DAILY"] as const;
async function recordRun(userId: string, bot: (typeof LADDER_RUN_BOTS)[number], status: "ok" | "warn" | "error", message: string): Promise<void> {
    try {
        await db.botRun.create({ data: { userId, bot, status, message: message.slice(0, 500) } });
        if (bot === "LADDER_SYNC") {
            // 48 runs a day: keep only the last 7 days of sync rows.
            await db.botRun.deleteMany({ where: { userId, bot, runAt: { lt: new Date(Date.now() - 7 * 86400_000) } } });
        }
    } catch (e) {
        console.error("ladder recordRun failed", e);
    }
}

/** Emails (at most every 6 h) when the bot wallet's SOL is under the reserve. Never throws. */
async function checkLowSol(userId: string, wallet: PublicKey): Promise<void> {
    try {
        const connection = new Connection(getRpcUrl(), "confirmed");
        const balance = Number(await connection.getBalance(wallet, "confirmed")) / 1e9;
        if (balance < MIN_SOL_FOR_FEES) {
            await sendLadderAlert(userId, "LOW_SOL", `SOL sub rezervă în portofelul botului (${balance.toFixed(3)} SOL)`, [
                `Portofelul botului are ${balance.toFixed(4)} SOL, sub rezerva de ${MIN_SOL_FOR_FEES} SOL păstrată pentru taxe și chirii de conturi.`,
                `Alimentează-l cu SOL ca ordinele și depunerile în colateral să nu se blocheze.`,
            ]);
        }
    } catch (e) {
        console.warn("[ladder] SOL balance check failed:", e instanceof Error ? e.message : e);
    }
}

export async function syncLadderForAllUsers(trigger: OrdersSyncTrigger = "extern", opts: { quiet?: boolean } = {}): Promise<{ userId: string; filled: number; deposit: string | null }[]> {
    const rows = await db.solanaLadderPlan.findMany({ select: { userId: true } });
    const users = [...new Set(rows.map((r) => r.userId))];
    const out: { userId: string; filled: number; deposit: string | null }[] = [];
    for (const userId of users) {
        try {
            const settings = await db.solanaSettings.findUnique({ where: { userId } });
            if (!settings) continue;
            const keypair = await loadBotKeypair();
            if (keypair.publicKey.toBase58() !== settings.walletAddress) continue;
            await backfillPlanIds(userId);
            const plans = await db.solanaLadderPlan.findMany({ where: { userId } });
            let filled = 0;
            for (const plan of plans) filled += (await reconcile(userId, plan, settings.walletAddress)).filled;
            const dep = plans.some((p) => p.depositToLend) ? await depositPending(userId, settings.walletAddress) : null;
            out.push({ userId, filled, deposit: dep });
            const open = await db.solanaLadderOrder.count({ where: { userId, status: "PLACED" } });
            const failedDeposit = dep !== null && /eșu|eroare|error|fail/i.test(dep);
            await checkLowSol(userId, keypair.publicKey);
            // Fast-mode runs (every minute near an order) are only written down when something happened.
            if (opts.quiet && filled === 0 && !dep) continue;
            await recordRun(
                userId,
                "LADDER_SYNC",
                failedDeposit ? "warn" : "ok",
                `[${trigger}] ${open} ordine deschise · ${filled} execuții noi · ${dep ? `depunere: ${dep}` : "nicio depunere de făcut"}`,
            );
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            out.push({ userId, filled: 0, deposit: msg });
            await recordRun(userId, "LADDER_SYNC", "error", `[${trigger}] ${msg}`);
        }
    }
    return out;
}

export async function runSolanaLadderForAllUsers(): Promise<{ userId: string; ok: boolean; note: string }[]> {
    const rows = await db.solanaLadderPlan.findMany({ select: { userId: true } });
    const users = [...new Set(rows.map((r) => r.userId))];
    const out: { userId: string; ok: boolean; note: string }[] = [];
    for (const userId of users) {
        const r = await runLadderForUser(userId, { origin: "auto" });
        out.push({ userId, ...r });
        await recordRun(userId, "LADDER_DAILY", r.ok ? "ok" : "error", `Recalculare zilnică: ${r.note}`);
    }
    return out;
}
