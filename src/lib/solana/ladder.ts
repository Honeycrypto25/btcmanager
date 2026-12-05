import "server-only";
import { Connection } from "@solana/web3.js";
import { db } from "@/lib/db";
import { loadBotKeypair, getRpcUrl, getUsdcBalance } from "./wallet";
import { cancelTriggerV1Order, createTriggerBuyOrder, getActiveTriggerOrders, getHistoricalTriggerOrder, getSolPriceUsd } from "./jupiter";
import { SOL_DECIMALS, SOL_MINT, USDC_DECIMALS, USDC_MINT } from "./constants";
import { listSweepLendPositions, prepareLendDeposit, sendPreparedDeposit } from "./lend-deposit";
import { computeLadder, LADDER_MIN_ORDER_USD } from "./ladder-levels";

/**
 * Solana "ladder": progressive limit buys on the way down; every fill is deposited as collateral into the same
 * Jupiter Lend position the monthly sweep uses. Runs from the daily Solana cron (and on demand from the page).
 * Never throws: every outcome is written to SolanaLadderLog.
 */

const toRaw = (amount: number, decimals: number) => Math.round(amount * 10 ** decimals).toString();
const fromRaw = (raw: string, decimals: number) => Number(raw) / 10 ** decimals;
const MAX_OPS_PER_RUN = 30; // place/cancel calls per run, to stay inside the cron's time limit
const KEEP_TOLERANCE = 0.15; // an order whose amount is within 15% of the new target is left alone
const MIN_SOL_FOR_FEES = 0.015;
const MIN_DEPOSIT_SOL = 0.1; // deposits are rounded DOWN to 1 decimal

async function log(userId: string, level: "info" | "warn" | "error", message: string) {
    await db.solanaLadderLog.create({ data: { userId, level, message } }).catch(() => undefined);
}

export interface LadderRunResult {
    ok: boolean;
    note: string;
}

type Plan = NonNullable<Awaited<ReturnType<typeof db.solanaLadderPlan.findUnique>>>;

async function reconcile(userId: string, plan: Plan, wallet: string): Promise<{ filled: number; cancelled: number }> {
    const open = await db.solanaLadderOrder.findMany({ where: { userId, status: "PLACED" } });
    const out = { filled: 0, cancelled: 0 };
    if (open.length === 0) return out;
    const active = await getActiveTriggerOrders(wallet);
    const now = new Date();
    for (const o of open) {
        if (active.has(o.jupiterOrderKey)) {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } });
            continue;
        }
        const order = await getHistoricalTriggerOrder(wallet, o.jupiterOrderKey);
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
                await log(userId, "warn", `Nivel ${o.levelIndex}: executat, dar sumele nu au putut fi citite — verifică manual (${o.jupiterOrderKey}).`);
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
                await log(userId, "info", `Nivel ${o.levelIndex} executat: $${usdcSpent.toFixed(2)} → ${solNet.toFixed(4)} SOL la ~$${(usdcSpent / solNet).toFixed(2)}.`);
            }
        } else if (order.status === "Cancelled") {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: now, lastCheckedAt: now } });
            out.cancelled++;
            await log(userId, "warn", `Nivel ${o.levelIndex}: ordinul a fost anulat la Jupiter (nu de plan).`);
        } else {
            await db.solanaLadderOrder.update({ where: { id: o.id }, data: { lastCheckedAt: now } });
        }
    }
    return out;
}

/** Deposits all filled-but-not-yet-deposited SOL into the Lend position, rounded DOWN to 1 decimal, with retries. */
async function depositPending(userId: string, wallet: string): Promise<string | null> {
    const pending = await db.solanaLadderOrder.findMany({ where: { userId, status: "FILLED", depositStatus: { in: ["PENDING", "FAILED"] } } });
    if (pending.length === 0) return null;
    const total = pending.reduce((s, o) => s + Number(o.solReceived ?? 0), 0);
    const amount = Math.floor(total * 10 + 1e-9) / 10;
    if (amount < MIN_DEPOSIT_SOL) {
        await log(userId, "info", `SOL de depus: ${total.toFixed(4)} — sub ${MIN_DEPOSIT_SOL} SOL, aștept următoarele execuții.`);
        return `sub ${MIN_DEPOSIT_SOL} SOL de depus`;
    }

    const fail = async (message: string) => {
        await db.solanaLadderOrder.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { depositStatus: "FAILED", depositError: message.slice(0, 500), depositAttempts: { increment: 1 } } });
        await log(userId, "error", `Depunerea în colateral a eșuat (SOL-ul rămâne în portofel, se reîncearcă): ${message}`);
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
    if (balanceSol < amount + MIN_SOL_FOR_FEES) return fail(`SOL insuficient în portofel: ${balanceSol.toFixed(4)} (trebuie ${amount} + ${MIN_SOL_FOR_FEES} pentru taxe).`);

    const { positions, error } = await listSweepLendPositions(owner);
    if (error) return fail(`Nu pot citi pozițiile Lend: ${error}`);
    if (!positions.some((p) => p.id === positionId && p.vaultId === vaultId)) return fail(`Poziția #${positionId} nu mai e deschisă sau nu are SOL ca și colateral.`);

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
                const sources = pending.map((o) => `nivel ${o.levelIndex} ($${Number(o.limitPriceUsd).toFixed(2)}): ${Number(o.solReceived ?? 0).toFixed(4)} SOL`).join("; ");
                await log(userId, "info", `Depus ${amount} SOL ca și colateral în poziția #${positionId}, din execuțiile planului (${sources}). https://solscan.io/tx/${signature}${total - amount > 1e-6 ? ` (rămân ${(total - amount).toFixed(4)} SOL în portofel, sub rotunjirea la 1 zecimală)` : ""}`);
                return null;
            }
        } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
        }
        if (attempt < 3) await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
    return fail(lastErr || "eroare necunoscută");
}

async function cancelPlaced(userId: string, orderId: string, keypair: Awaited<ReturnType<typeof loadBotKeypair>>, reason: string): Promise<boolean> {
    const o = await db.solanaLadderOrder.findUnique({ where: { id: orderId } });
    if (!o || o.status !== "PLACED") return false;
    try {
        await cancelTriggerV1Order({ keypair, orderKey: o.jupiterOrderKey });
    } catch (e) {
        const active = await getActiveTriggerOrders(keypair.publicKey.toBase58()).catch(() => null);
        if (active && !active.has(o.jupiterOrderKey)) {
            await log(userId, "warn", `Nivel ${o.levelIndex}: ordinul nu mai e activ la Jupiter (probabil executat) — îl lămuresc la următoarea sincronizare.`);
            return false;
        }
        await log(userId, "error", `Nivel ${o.levelIndex}: anularea a eșuat: ${e instanceof Error ? e.message : String(e)}`);
        return false;
    }
    await db.solanaLadderOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    await log(userId, "info", `Nivel ${o.levelIndex} ($${Number(o.limitPriceUsd).toFixed(2)}): ordin anulat — ${reason}.`);
    return true;
}

/** Cancels every resting ladder order (used when stopping the plan or re-anchoring). */
export async function cancelAllLadderOrders(userId: string, reason: string): Promise<{ cancelled: number; failed: number }> {
    const keypair = await loadBotKeypair();
    const placed = await db.solanaLadderOrder.findMany({ where: { userId, status: "PLACED" } });
    let cancelled = 0;
    let failed = 0;
    for (const o of placed) {
        if (await cancelPlaced(userId, o.id, keypair, reason)) cancelled++;
        else failed++;
    }
    return { cancelled, failed };
}

async function rebuild(userId: string, plan: Plan, wallet: string): Promise<string> {
    const keypair = await loadBotKeypair();
    const priceNow = await getSolPriceUsd();
    const filledAll = await db.solanaLadderOrder.findMany({ where: { userId, status: "FILLED" }, select: { cycle: true, levelIndex: true, usdcSpent: true } });
    const spent = filledAll.reduce((s, o) => s + Number(o.usdcSpent ?? 0), 0);
    const done = new Set<number>(filledAll.filter((o) => o.cycle === plan.cycle).map((o) => o.levelIndex));
    const budgetRemaining = Math.max(0, Number(plan.budgetUsd) - spent);

    const placed = await db.solanaLadderOrder.findMany({ where: { userId, status: "PLACED", cycle: plan.cycle } });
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
    });

    let ops = 0;
    const byLevel = new Map(placed.map((o) => [o.levelIndex, o]));
    // 1) cancel what is no longer valid or whose amount changed too much (frees USDC first)
    for (const o of placed) {
        const lv = levels.find((l) => l.index === o.levelIndex);
        const target = lv && lv.eligible ? lv.amountUsd : 0;
        const cur = Number(o.amountUsd);
        const keep = target >= LADDER_MIN_ORDER_USD && Math.abs(target - cur) / cur <= KEEP_TOLERANCE;
        if (keep) continue;
        if (ops >= MAX_OPS_PER_RUN) break;
        const reason = target >= LADDER_MIN_ORDER_USD ? `suma s-a recalculat ($${cur.toFixed(2)} → $${target.toFixed(2)})` : "nivelul nu mai e valid";
        if (await cancelPlaced(userId, o.id, keypair, reason)) byLevel.delete(o.levelIndex);
        ops++;
    }

    // 2) place missing orders
    let placedNow = 0;
    const skipped: string[] = [];
    for (const lv of levels) {
        if (!lv.eligible || lv.amountUsd < LADDER_MIN_ORDER_USD) continue;
        if (byLevel.has(lv.index)) continue;
        if (ops >= MAX_OPS_PER_RUN) {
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
                data: { userId, cycle: plan.cycle, levelIndex: lv.index, limitPriceUsd: lv.price, amountUsd: lv.amountUsd, solPlanned, jupiterOrderKey: orderKey, txSignature },
            });
            placedNow++;
            await log(userId, "info", `Nivel ${lv.index}: ordin plasat $${lv.amountUsd.toFixed(2)} la $${lv.price.toFixed(2)} (~${solPlanned.toFixed(3)} SOL).`);
        } catch (e) {
            await log(userId, "error", `Nivel ${lv.index}: plasarea a eșuat: ${e instanceof Error ? e.message : String(e)}`);
        }
        ops++;
    }
    const openCount = await db.solanaLadderOrder.count({ where: { userId, status: "PLACED" } });
    return `SOL $${priceNow.toFixed(2)} · ordine active ${openCount} · plasate acum ${placedNow} · rămas din buget $${budgetRemaining.toFixed(2)}${skipped.length ? ` · amânate: ${skipped.join(", ")}` : ""}`;
}

export async function runLadderForUser(userId: string, opts: { origin?: "auto" | "manual" } = {}): Promise<LadderRunResult> {
    const plan = await db.solanaLadderPlan.findUnique({ where: { userId } });
    if (!plan) return { ok: true, note: "Nu există plan." };
    const finish = async (ok: boolean, note: string) => {
        await db.solanaLadderPlan.update({ where: { userId }, data: { lastRunAt: new Date(), lastRunStatus: ok ? "ok" : "error", lastRunNote: note } }).catch(() => undefined);
        return { ok, note };
    };
    try {
        const settings = await db.solanaSettings.findUnique({ where: { userId } });
        if (!settings) return await finish(false, "Salvează întâi setările botului Solana.");
        const keypair = await loadBotKeypair();
        if (keypair.publicKey.toBase58() !== settings.walletAddress) return await finish(false, "Cheia botului nu corespunde portofelului din setări.");
        const wallet = settings.walletAddress;

        const rec = await reconcile(userId, plan, wallet);
        const depErr = plan.depositToLend ? await depositPending(userId, wallet) : null;

        let note = `${opts.origin === "manual" ? "Manual" : "Automat"}: ${rec.filled} executate, ${rec.cancelled} anulate extern.`;
        if (plan.enabled) {
            note += ` ${await rebuild(userId, plan, wallet)}`;
        } else {
            note += " Plan oprit — nu plasez ordine noi.";
        }
        if (depErr) return await finish(false, `${note} · depunere: ${depErr}`);
        return await finish(true, note);
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await log(userId, "error", `Rulare eșuată: ${msg}`);
        return await finish(false, msg);
    }
}

export async function runSolanaLadderForAllUsers(): Promise<{ userId: string; ok: boolean; note: string }[]> {
    const plans = await db.solanaLadderPlan.findMany({ select: { userId: true } });
    const out: { userId: string; ok: boolean; note: string }[] = [];
    for (const p of plans) out.push({ userId: p.userId, ...(await runLadderForUser(p.userId, { origin: "auto" })) });
    return out;
}
