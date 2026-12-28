import "server-only";
import { Connection } from "@solana/web3.js";
import { db } from "@/lib/db";
import type { PolygonTokenSettings, PolygonTokenLot } from "@prisma/client";
import { createTriggerBuyOrder, executeSwap, getActiveTriggerOrders, getHistoricalTriggerOrder, getSwapQuote, getTokenPriceUsd, SwapExpiredError } from "@/lib/solana/jupiter";
import { getRpcUrl, getSplTokenBalance, getUsdcBalance } from "@/lib/solana/wallet";
import { USDC_DECIMALS, USDC_MINT } from "@/lib/solana/constants";
import { prepareLendDeposit, sendPreparedDeposit } from "@/lib/solana/lend-deposit";
import { notifyRebuyFilled, notifyRebuyOrderPlaced, notifyTokenSold } from "@/lib/email/tx-notify";
import { loadGeodKeypair, getSolBalance } from "./wallet";
import { CBBTC_DECIMALS, CBBTC_MINT, GEOD_LEND_POSITION_ID, GEOD_LEND_VAULT_ID, GEOD_MINT, GEOD_SOL_DECIMALS, MIN_PROFIT_CONVERT_USD, MIN_SOL_FOR_FEES } from "./constants";

/**
 * The GEOD reverse DCA on Solana — same rules as the Polygon bot it replaces: every `intervalHours` sell
 * `sellAmountUsd` worth of GEOD for USDC, and place a buy-back order for the SAME number of GEOD `buybackDipPercent`
 * lower; the difference is profit. New on Solana: the profit of FINISHED cycles becomes cbBTC collateral in the
 * Jupiter Lend position (see constants.ts). Lots live in the same PolygonTokenLot table (chain = "solana").
 */

const units = (n: number, decimals: number) => BigInt(Math.round(n * 10 ** decimals)).toString();

/** Places the buy-back order of one lot. Claims the lot first, so two runs can never place two orders for it. */
export async function placeBuybackOrder(settings: PolygonTokenSettings, lot: PolygonTokenLot): Promise<boolean> {
    const claim = `placing:${Date.now()}`;
    const claimed = await db.polygonTokenLot.updateMany({
        where: { id: lot.id, chain: "solana", status: "PENDING_BUYBACK_ORDER", solanaOrderKey: null },
        data: { solanaOrderKey: claim },
    });
    if (claimed.count !== 1) return false;
    const keypair = await loadGeodKeypair();
    const usdc = Number(lot.usdcToBuyback);
    const tokens = Number(lot.tokenSold);
    let orderKey: string;
    try {
        ({ orderKey } = await createTriggerBuyOrder({
            keypair,
            usdcMint: USDC_MINT,
            solMint: GEOD_MINT,
            makingAmountRaw: units(usdc, USDC_DECIMALS),
            takingAmountRaw: units(tokens, GEOD_SOL_DECIMALS),
        }));
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await db.polygonTokenLot.update({ where: { id: lot.id }, data: { solanaOrderKey: null, notes: `Ordinul de răscumpărare nu a putut fi pus: ${message}` } });
        return false;
    }
    const targetPriceUsd = lot.targetPriceUsd ? Number(lot.targetPriceUsd) : usdc / tokens;
    await db.polygonTokenLot.update({
        where: { id: lot.id },
        data: { status: "OPEN", solanaOrderKey: orderKey, targetPriceUsd, tokenBuybackPlanned: tokens, buybackOrderCreatedAt: new Date(), notes: null },
    });
    await notifyRebuyOrderPlaced({ tokenSymbol: settings.tokenSymbol, tokenSold: tokens, sellPriceUsd: Number(lot.sellPriceUsd), usdcToBuyback: usdc, targetPriceUsd, buybackDipPercent: Number(settings.buybackDipPercent) });
    return true;
}

/** Settles the open buy-back orders of this bot against Jupiter (filled / cancelled). */
export async function reconcileGeodOrders(settings: PolygonTokenSettings): Promise<{ checked: number; filled: number; cancelled: number }> {
    const open = await db.polygonTokenLot.findMany({ where: { settingsId: settings.id, chain: "solana", status: "OPEN" } });
    const result = { checked: open.length, filled: 0, cancelled: 0 };
    if (open.length === 0) return result;
    const wallet = (await loadGeodKeypair()).publicKey.toBase58();
    const active = await getActiveTriggerOrders(wallet, { source: "GEOD" });
    for (const lot of open) {
        if (!lot.solanaOrderKey || active.has(lot.solanaOrderKey)) continue;
        const order = await getHistoricalTriggerOrder(wallet, lot.solanaOrderKey, "GEOD");
        if (!order) continue; // not in the history yet — try again next time
        if (order.status === "Completed") {
            const trades = order.trades ?? [];
            const spent = trades.reduce((s, t) => s + Number(t.rawInputAmount), 0) / 10 ** USDC_DECIMALS;
            const got = trades.reduce((s, t) => s + Number(t.rawOutputAmount), 0) / 10 ** GEOD_SOL_DECIMALS;
            const usdcSpent = spent > 0 ? spent : Number(lot.usdcToBuyback);
            const tokenReacquired = got > 0 ? got : Number(lot.tokenSold);
            await db.polygonTokenLot.update({ where: { id: lot.id }, data: { status: "FILLED", filledAt: new Date(), usdcSpent, tokenReacquired, lastCheckedAt: new Date() } });
            result.filled++;
            await notifyRebuyFilled({ tokenSymbol: settings.tokenSymbol, tokenReacquired, usdcSpent, buybackPriceUsd: usdcSpent / tokenReacquired, originalSellPriceUsd: Number(lot.sellPriceUsd) });
        } else if (order.status === "Cancelled") {
            await db.polygonTokenLot.update({ where: { id: lot.id }, data: { status: "CANCELLED", lastCheckedAt: new Date(), notes: "Ordin anulat în Jupiter (USDC înapoi în wallet)." } });
            result.cancelled++;
        }
    }
    return result;
}

/** Buys cbBTC with exactly 1% slippage allowed, retried the same way as the GEOD sale (a failed swap buys nothing). */
async function buyCbbtc(usdc: number, keypair: Parameters<typeof executeSwap>[1]) {
    let expired = 0;
    for (let attempt = 1; ; attempt++) {
        const quote = await getSwapQuote({ inputMint: USDC_MINT, outputMint: CBBTC_MINT, amount: units(usdc, USDC_DECIMALS), slippageBps: 100 });
        try {
            const { signature } = await executeSwap(quote, keypair, { fixedSlippage: true });
            return { quote, signature };
        } catch (err) {
            const slipped = /"Custom":"?6001\b|custom program error: 0x1771\b/.test(err instanceof Error ? err.message : String(err));
            const retry = err instanceof SwapExpiredError ? ++expired <= 1 : slipped;
            if (attempt >= 3 || !retry) throw err;
        }
    }
}

/**
 * Turns the profit of Solana cycles into cbBTC and deposits it into the lend position, once it adds up to $1 or
 * more. The profit is free USDC as soon as the GEOD is sold (the buy-back order only locks the rest), so it is
 * converted right away; summary.ts reports how much of it is "covered" by buy-back orders that have since filled. Lots are claimed before the swap, so their profit can never be converted twice; a swap that worked but
 * could not be deposited is kept as "SWAPPED" and only the deposit is retried. Migrated Polygon lots are left out
 * (their profit is already USDC on Polygon).
 */
export async function convertGeodProfit(userId: string): Promise<string> {
    // 1) finish deposits of earlier swaps
    const waiting = await db.geodProfitDeposit.findMany({ where: { userId, status: "SWAPPED" }, orderBy: { createdAt: "asc" } });
    for (const d of waiting) await depositCbbtc(d.id);

    // 2) new profit. Only WHOLE dollars are converted; the cents stay as profit waiting for the next conversion. The
    //    waiting part is not stored anywhere: it is the profit of all lots minus what was already converted. (Lots are
    //    claimed whole, so the cents of a claimed lot live in this difference.)
    const lots = await db.polygonTokenLot.findMany({ where: { userId, chain: "solana", status: { in: ["PENDING_BUYBACK_ORDER", "OPEN", "FILLED"] }, migratedAt: null, profitDepositId: null } });
    if (lots.length === 0) return "niciun profit nou de convertit";
    const booked = await db.polygonTokenLot.findMany({ where: { userId, chain: "solana", migratedAt: null, OR: [{ status: { in: ["PENDING_BUYBACK_ORDER", "OPEN", "FILLED"] } }, { profitDepositId: { not: null } }] }, select: { usdcProfit: true } });
    const converted = await db.geodProfitDeposit.findMany({ where: { userId, status: { in: ["SWAPPING", "SWAPPED", "DEPOSITED"] } }, select: { usdc: true } });
    const carry = Math.floor((booked.reduce((s, l) => s + Number(l.usdcProfit), 0) - converted.reduce((s, d) => s + Number(d.usdc), 0)) * 10 ** USDC_DECIMALS) / 10 ** USDC_DECIMALS;
    const profit = Math.floor(carry + 1e-9); // whole USDC
    if (profit < MIN_PROFIT_CONVERT_USD) return `profit neconvertit $${carry.toFixed(2)} (sub $${MIN_PROFIT_CONVERT_USD})`;

    const keypair = await loadGeodKeypair();
    const wallet = keypair.publicKey.toBase58();
    if ((await getSolBalance(wallet)) < MIN_SOL_FOR_FEES) return "prea puțin SOL pentru comisioane în wallet-ul GEOD";
    // USDC promised to orders that are not placed yet stays untouched (placed orders are already escrowed by Jupiter).
    const pending = await db.polygonTokenLot.findMany({ where: { userId, chain: "solana", status: "PENDING_BUYBACK_ORDER" } });
    const reserved = pending.reduce((s, l) => s + Number(l.usdcToBuyback), 0);
    const usdcBalance = await getUsdcBalance(wallet);
    if (usdcBalance - reserved < profit) return `USDC liber insuficient ($${(usdcBalance - reserved).toFixed(2)}) pentru $${profit.toFixed(2)}`;

    const deposit = await db.geodProfitDeposit.create({ data: { userId, usdc: profit, status: "SWAPPING" } });
    const claimed = await db.polygonTokenLot.updateMany({ where: { id: { in: lots.map((l) => l.id) }, profitDepositId: null }, data: { profitDepositId: deposit.id } });
    if (claimed.count !== lots.length) {
        // another run is converting these at the same moment
        await db.polygonTokenLot.updateMany({ where: { profitDepositId: deposit.id }, data: { profitDepositId: null } });
        await db.geodProfitDeposit.delete({ where: { id: deposit.id } });
        return "alt proces convertește deja";
    }

    try {
        const before = await getSplTokenBalance(wallet, CBBTC_MINT);
        const { quote, signature } = await buyCbbtc(profit, keypair);
        const after = await getSplTokenBalance(wallet, CBBTC_MINT).catch(() => before);
        const received = after - before > 0 ? after - before : Number(quote.outAmount) / 10 ** CBBTC_DECIMALS;
        const cbbtc = Math.floor(received * 10 ** CBBTC_DECIMALS + 1e-6) / 10 ** CBBTC_DECIMALS;
        await db.geodProfitDeposit.update({ where: { id: deposit.id }, data: { status: "SWAPPED", cbbtc, cbbtcPriceUsd: cbbtc > 0 ? profit / cbbtc : null, swapSignature: signature } });
    } catch (err) {
        // Nothing was bought: give the lots back so the next run tries again.
        await db.polygonTokenLot.updateMany({ where: { profitDepositId: deposit.id }, data: { profitDepositId: null } });
        await db.geodProfitDeposit.delete({ where: { id: deposit.id } });
        throw err;
    }
    await depositCbbtc(deposit.id);
    return `convertit $${profit.toFixed(2)} în cbBTC (rest $${(carry - profit).toFixed(2)} rămâne pentru următoarea)`;
}

/** Owner of the lend position, read from Jupiter's public data — deposits are addressed to their position. */
export async function geodPositionInfo(): Promise<{ owner: string; supplyCbbtc: number; debtUsdc: number; liquidationThreshold: number; cbbtcPrice: number | null }> {
    const res = await fetch(`https://api.solana.fluid.io/v2/main/borrowing/vaults/${GEOD_LEND_VAULT_ID}/nfts/${GEOD_LEND_POSITION_ID}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Nu pot citi poziția Jupiter Lend #${GEOD_LEND_POSITION_ID} (${res.status}).`);
    const j = (await res.json()) as { ownerAddress?: string; supply?: string; borrow?: string; vault?: { liquidationThreshold?: string; supplyToken?: { token0?: { address?: string; price?: string } } } };
    if (j.vault?.supplyToken?.token0?.address !== CBBTC_MINT || !j.ownerAddress) throw new Error("Poziția din Jupiter Lend nu arată a cbBTC — nu depun.");
    return {
        owner: j.ownerAddress,
        supplyCbbtc: Number(j.supply ?? 0) / 10 ** CBBTC_DECIMALS,
        debtUsdc: Number(j.borrow ?? 0) / 10 ** USDC_DECIMALS,
        liquidationThreshold: Number(j.vault.liquidationThreshold ?? 0) / 1000,
        cbbtcPrice: Number(j.vault.supplyToken.token0.price) || null,
    };
}

async function depositCbbtc(depositId: string): Promise<void> {
    const d = await db.geodProfitDeposit.findUnique({ where: { id: depositId } });
    if (!d || d.status !== "SWAPPED") return;
    try {
        const keypair = await loadGeodKeypair();
        const { owner } = await geodPositionInfo();
        const connection = new Connection(getRpcUrl(), "confirmed");
        const amount = BigInt(units(Number(d.cbbtc), CBBTC_DECIMALS));
        const prepared = await prepareLendDeposit(connection, keypair, { owner, vaultId: GEOD_LEND_VAULT_ID, positionId: GEOD_LEND_POSITION_ID, lamports: amount, spl: true });
        if (!prepared.simulation.ok) throw new Error(`Simularea depunerii a eșuat: ${prepared.simulation.error}`);
        const signature = await sendPreparedDeposit(connection, prepared, "Depunere cbBTC");
        await db.geodProfitDeposit.update({ where: { id: d.id }, data: { status: "DEPOSITED", depositSignature: signature, depositedAt: new Date(), error: null } });
    } catch (err) {
        await db.geodProfitDeposit.update({ where: { id: d.id }, data: { error: err instanceof Error ? err.message : String(err) } });
    }
}

/** Jupiter's "price moved past the slippage limit" (6001 / 0x1771). The swap did not happen, so it is safe to try again. */
const isSlippageError = (e: unknown) => /"Custom":"?6001\b|custom program error: 0x1771\b/.test(e instanceof Error ? e.message : String(e));
const SELL_ATTEMPTS = 3;

/**
 * Sells GEOD for USDC within the bot's slippage limit, with a fresh quote for each attempt. Retried when the price moved
 * past the limit, and once when the transaction expired without reaching the chain (nothing was sold, so no double sale).
 */
async function sellGeod(tokens: number, slippageBps: number, keypair: Parameters<typeof executeSwap>[1]) {
    let expired = 0;
    for (let attempt = 1; ; attempt++) {
        const quote = await getSwapQuote({ inputMint: GEOD_MINT, outputMint: USDC_MINT, amount: units(tokens, GEOD_SOL_DECIMALS), slippageBps });
        try {
            const { signature } = await executeSwap(quote, keypair, { fixedSlippage: true });
            return { quote, signature };
        } catch (err) {
            // One retry only for an expiry: each one takes about a minute and the run has a time limit.
            const retry = err instanceof SwapExpiredError ? ++expired <= 1 : isSlippageError(err);
            if (attempt >= SELL_ATTEMPTS || !retry) throw err;
        }
    }
}

/** Sells one cycle's worth of GEOD and records the lot; the buy-back order is placed right after. */
async function sellCycle(settings: PolygonTokenSettings, force: boolean): Promise<{ action: "sold" | "skipped"; reason?: string; lotId?: string }> {
    const dueAt = settings.lastRunAt ? new Date(settings.lastRunAt.getTime() + settings.intervalHours * 3_600_000) : null;
    if (!force && dueAt && dueAt.getTime() > Date.now()) return { action: "skipped", reason: `next sell due at ${dueAt.toISOString()}` };

    const keypair = await loadGeodKeypair();
    const wallet = keypair.publicKey.toBase58();
    const sellUsd = Number(settings.sellAmountUsd);
    const price = await getTokenPriceUsd(GEOD_MINT);
    const tokens = Math.floor(sellUsd / price);
    if (tokens <= 0) return { action: "skipped", reason: `$${sellUsd} is less than 1 GEOD at $${price}` };
    const balance = await getSplTokenBalance(wallet, GEOD_MINT);
    if (balance < tokens) return { action: "skipped", reason: `only ${balance.toFixed(2)} GEOD available (~$${(balance * price).toFixed(2)}) — need $${sellUsd} worth` };
    if ((await getSolBalance(wallet)) < MIN_SOL_FOR_FEES) return { action: "skipped", reason: "not enough SOL for fees in the GEOD wallet" };

    // Claim this run before trading, so two triggers at the same moment cannot sell twice.
    if (!force) {
        const claim = await db.polygonTokenSettings.updateMany({ where: { id: settings.id, lastRunAt: settings.lastRunAt }, data: { lastRunAt: new Date() } });
        if (claim.count !== 1) return { action: "skipped", reason: "another run is already selling" };
    }

    let quote, signature: string, usdcBefore: number;
    try {
        usdcBefore = await getUsdcBalance(wallet);
        ({ quote, signature } = await sellGeod(tokens, settings.slippageBps, keypair));
    } catch (err) {
        if (!force) await db.polygonTokenSettings.update({ where: { id: settings.id }, data: { lastRunAt: settings.lastRunAt } });
        throw err;
    }
    const usdcAfter = await getUsdcBalance(wallet).catch(() => usdcBefore);
    const usdcReceived = usdcAfter - usdcBefore > 0 ? usdcAfter - usdcBefore : Number(quote.outAmount) / 10 ** USDC_DECIMALS;
    const sellPriceUsd = usdcReceived / tokens;
    const targetPriceUsd = sellPriceUsd * (1 - Number(settings.buybackDipPercent) / 100);
    const usdcToBuyback = Math.floor(tokens * targetPriceUsd * 10 ** USDC_DECIMALS) / 10 ** USDC_DECIMALS;
    const lot = await db.polygonTokenLot.create({
        data: {
            userId: settings.userId,
            settingsId: settings.id,
            chain: "solana",
            status: "PENDING_BUYBACK_ORDER",
            tokenSold: tokens,
            sellPriceUsd,
            usdcReceived,
            sellTxHash: signature,
            usdcToBuyback,
            usdcProfit: usdcReceived - usdcToBuyback,
            targetPriceUsd,
        },
    });
    await notifyTokenSold({ tokenSymbol: settings.tokenSymbol, tokenSold: tokens, sellPriceUsd, usdcReceived, usdcToBuyback, usdcProfit: usdcReceived - usdcToBuyback, sellTxUrl: `https://solscan.io/tx/${signature}` });
    await placeBuybackOrder(settings, lot);
    return { action: "sold", lotId: lot.id };
}

/** One full pass: settle fills, place missing orders, convert profit, then sell if the interval has passed. */
export async function runGeodSolana(settings: PolygonTokenSettings, opts: { force?: boolean } = {}): Promise<{ action: "sold" | "skipped" | "error"; reason?: string; lotId?: string }> {
    try {
        await reconcileGeodOrders(settings);
        const stuck = await db.polygonTokenLot.findMany({ where: { settingsId: settings.id, chain: "solana", status: "PENDING_BUYBACK_ORDER", solanaOrderKey: null }, take: 8 });
        for (const lot of stuck) await placeBuybackOrder(settings, lot);
        await convertGeodProfit(settings.userId).catch((e) => console.error("convertGeodProfit failed", e));
        const r = await sellCycle(settings, opts.force === true);
        if (r.action === "sold") {
            await db.polygonTokenSettings.update({ where: { id: settings.id }, data: { lastRunStatus: "ok", lastRunError: null } });
            // the profit of this sale is already free: buy cbBTC with it now (a failure is retried on the next run)
            await convertGeodProfit(settings.userId).catch((e) => console.error("convertGeodProfit failed", e));
        }
        return r;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // A failed sale puts lastRunAt back, so the date on the page is the last good run: say when this attempt was.
        const when = new Date().toISOString();
        const stamped = `Încercarea din ${when.slice(8, 10)}.${when.slice(5, 7)}, ${when.slice(11, 16)} UTC: ${message}`;
        await db.polygonTokenSettings.update({ where: { id: settings.id }, data: { lastRunStatus: "error", lastRunError: stamped } });
        return { action: "error", reason: message };
    }
}
