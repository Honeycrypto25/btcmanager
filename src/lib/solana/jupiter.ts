import "server-only";
import { jupiterBucket, logApiError, trackApiCall } from "@/lib/api-usage";
import { Connection, VersionedTransaction, Keypair } from "@solana/web3.js";
import { createPrivateKey, sign as ed25519Sign } from "crypto";
import bs58 from "bs58";
import { readFeeLamports, sendRawAndConfirm, TransactionExpiredError } from "./tx";
import { JUPITER_API_BASE, SOL_MINT } from "./constants";
import { getRpcUrl } from "./wallet";

function jupiterHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // Optional — an API key raises Jupiter's free-tier rate limits. Not
    // required for the volumes this bot runs at (a couple of calls/day).
    if (process.env.JUPITER_API_KEY) headers["x-api-key"] = process.env.JUPITER_API_KEY;
    return headers;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetch() that waits and retries on Jupiter's 429 "Too many requests"
 * (the free API-key tier allows ~1 request/second, and a migration or a
 * multi-page reconcile fires several back to back). Honors Retry-After
 * when present; gives up after 5 tries.
 */
async function fetchWithRateLimitRetry(url: string, init: RequestInit, source?: string): Promise<Response> {
    const bucket = jupiterBucket(url);
    const send = async () => {
        let r: Response;
        try {
            r = await fetch(url, init);
        } catch (e) {
            await trackApiCall("jupiter", bucket, "error");
            await logApiError({ provider: "jupiter", url, source, status: null, message: e instanceof Error ? e.message : String(e) });
            throw e;
        }
        await trackApiCall("jupiter", bucket, r.status);
        if (!r.ok) await logApiError({ provider: "jupiter", url, source, status: r.status, message: await r.clone().text().catch(() => "") });
        return r;
    };
    let res = await send();
    for (let attempt = 1; res.status === 429 && attempt <= 5; attempt++) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1200 * attempt);
        res = await send();
    }
    return res;
}

async function jupiterFetch<T>(url: string, init?: RequestInit, source?: string): Promise<T> {
    // Read-only calls are retried on a gateway hiccup (5xx, or a plain-text body such as "upstream request timeout"
    // instead of JSON). Writes (POST/PATCH) never are: repeating one could place or execute an order twice.
    const readOnly = !init?.method || init.method.toUpperCase() === "GET";
    for (let attempt = 0; ; attempt++) {
        // Creating, cancelling or executing an order changes the lists: forget what was read before (and after) it.
        const writesOrders = !readOnly && url.includes("/trigger/");
        if (writesOrders) forgetTriggerOrders();
        const res = await fetchWithRateLimitRetry(url, { ...init, headers: { ...jupiterHeaders(), ...(init?.headers || {}) } }, source);
        if (writesOrders) forgetTriggerOrders();
        const text = await res.text();
        let body: unknown = text;
        let isJson = true;
        try {
            body = JSON.parse(text);
        } catch {
            isJson = false;
        }
        if ((res.status >= 500 || !isJson) && readOnly && attempt < 2) {
            await sleep(1500 * (attempt + 1));
            continue;
        }
        if (!isJson) throw new Error(`Jupiter API error (${res.status}) on ${url}: ${text.slice(0, 200)}`);
        if (!res.ok) {
            throw new Error(`Jupiter API error (${res.status}) on ${url}: ${JSON.stringify(body)}`);
        }
        return body as T;
    }
}

// --- Swap API (used for the daily buy) ---

export interface QuoteResponse {
    inputMint: string;
    outputMint: string;
    inAmount: string;
    outAmount: string;
    otherAmountThreshold: string;
    slippageBps: number;
    priceImpactPct: string;
    [key: string]: unknown;
}

export async function getSwapQuote(params: {
    inputMint: string;
    outputMint: string;
    amount: string; // raw/atomic units
    slippageBps: number;
}): Promise<QuoteResponse> {
    const qs = new URLSearchParams({
        inputMint: params.inputMint,
        outputMint: params.outputMint,
        amount: params.amount,
        slippageBps: String(params.slippageBps),
        restrictIntermediateTokens: "true",
    });
    return jupiterFetch<QuoteResponse>(`${JUPITER_API_BASE}/swap/v1/quote?${qs.toString()}`);
}

interface SwapTxResponse {
    swapTransaction: string; // base64
    lastValidBlockHeight?: number;
}

/** Thrown when a swap tx was definitively NOT included before its blockhash expired — safe to retry with a fresh quote (no double-buy risk). */
export class SwapExpiredError extends Error {
    constructor(signature: string) {
        super(`Signature ${signature} has expired: block height exceeded (tranzacția nu a intrat în blockchain).`);
        this.name = "SwapExpiredError";
    }
}

/**
 * Builds, signs, sends and confirms a swap transaction from a quote.
 * The tx is re-broadcast every ~2s until it lands or its blockhash expires
 * (a single send is easily dropped under congestion). On expiry the
 * signature status is checked one last time; only if it truly never landed
 * a SwapExpiredError is thrown, so callers can safely retry.
 */
/** `fixedSlippage` keeps the quote's own slippageBps; by default Jupiter picks the tolerance itself. */
/** The swap was refused on-chain because the price moved past the allowed slippage: nothing was traded. */
export const isSlippageError = (e: unknown) => /"Custom":"?6001\b|custom program error: 0x1771\b/.test(e instanceof Error ? e.message : String(e));

export async function executeSwap(quoteResponse: QuoteResponse, keypair: Keypair, opts: { fixedSlippage?: boolean } = {}): Promise<{ signature: string; feeLamports: number }> {
    const { swapTransaction, lastValidBlockHeight: jupLastValid } = await jupiterFetch<SwapTxResponse>(`${JUPITER_API_BASE}/swap/v1/swap`, {
        method: "POST",
        body: JSON.stringify({
            quoteResponse,
            userPublicKey: keypair.publicKey.toBase58(),
            dynamicComputeUnitLimit: true,
            dynamicSlippage: !opts.fixedSlippage,
            prioritizationFeeLamports: {
                priorityLevelWithMaxLamports: { maxLamports: 2_000_000, priorityLevel: "veryHigh" },
            },
        }),
    });

    const tx = VersionedTransaction.deserialize(Buffer.from(swapTransaction, "base64"));
    await tx.sign([keypair]);
    const raw = tx.serialize();

    const connection = new Connection(getRpcUrl(), "confirmed");
    const lastValidBlockHeight = jupLastValid !== undefined && jupLastValid !== null ? BigInt(jupLastValid) : BigInt(await connection.getBlockHeight("confirmed")) + 150n;

    let signature: string;
    try {
        signature = await sendRawAndConfirm(connection, raw, lastValidBlockHeight, "Swap transaction");
    } catch (err) {
        if (err instanceof TransactionExpiredError) throw new SwapExpiredError(err.signature);
        throw err;
    }

    // Read back the actual network fee paid (base fee + any priority fee), for
    // accurate cost tracking. RPC read replicas can lag, so this retries briefly
    // rather than silently recording a $0 fee.
    const feeLamports = await readFeeLamports(connection, signature);

    return { signature, feeLamports };
}

// --- Ultra API (used for the Eva buy — see the comment below) ---
//
// The classic Swap API above (a.k.a. "Metis") flat-out refuses to quote
// some very thin/low-liquidity SPL tokens with a routing-level
// TOKEN_NOT_TRADABLE error, even when a real route exists — confirmed by
// hand for EVA (~$3k pool): /swap/v1/quote rejects USDC->EVA outright,
// while Jupiter's newer Ultra order/execute API finds a route through
// SOL (USDC->SOL->EVA) at ~-2.2% price impact. Ultra also does its own
// submission/landing (no separate sendRawTransaction/confirmTransaction
// step needed) and reports the ACTUAL filled output amount rather than a
// pre-trade quote. Used only for eva-dca.ts's buy step; the SOL module
// keeps using the classic Swap API above since it works fine there and
// there's no reason to touch working code.
const ULTRA_API_BASE = "https://lite-api.jup.ag/ultra/v1";

export interface UltraOrderResponse {
    inputMint: string;
    outputMint: string;
    inAmount: string;
    outAmount: string;
    priceImpactPct: string;
    transaction: string | null; // null if no route / no taker provided
    requestId: string;
    [key: string]: unknown;
}

/**
 * Ultra has no slippageBps request param — unlike the classic Swap API, it
 * manages execution slippage itself as part of "handling ... transaction
 * landing" (per Jupiter's docs), so EvaSettings.slippageBps is not
 * consulted for this call.
 */
export async function getUltraOrder(params: {
    inputMint: string;
    outputMint: string;
    amount: string; // raw/atomic units
    taker: string; // wallet that will sign — required to get back a signable `transaction`
}): Promise<UltraOrderResponse> {
    const qs = new URLSearchParams({
        inputMint: params.inputMint,
        outputMint: params.outputMint,
        amount: params.amount,
        taker: params.taker,
    });
    const order = await jupiterFetch<UltraOrderResponse>(`${ULTRA_API_BASE}/order?${qs.toString()}`);
    if (!order.transaction) {
        throw new Error(
            `Jupiter Ultra order returned no route/transaction for ${params.inputMint} -> ${params.outputMint} (requestId ${order.requestId})`
        );
    }
    return order;
}

interface UltraExecuteResponse {
    status: "Success" | "Failed";
    signature: string;
    code: number;
    error?: string;
    inputAmountResult?: string;
    outputAmountResult?: string;
}

/** Signs and submits an Ultra order. Returns the actual filled output amount (raw units), not the pre-trade quote. */
export async function executeUltraOrder(
    order: UltraOrderResponse,
    keypair: Keypair
): Promise<{ signature: string; outAmountRaw: string; feeLamports: number }> {
    const tx = VersionedTransaction.deserialize(Buffer.from(order.transaction as string, "base64"));
    await tx.sign([keypair]);
    const signedTransaction = Buffer.from(tx.serialize()).toString("base64");

    const executed = await jupiterFetch<UltraExecuteResponse>(`${ULTRA_API_BASE}/execute`, {
        method: "POST",
        body: JSON.stringify({ signedTransaction, requestId: order.requestId }),
    });

    if (executed.status !== "Success") {
        throw new Error(`Ultra swap failed: ${executed.error ?? "unknown error"} (code ${executed.code}, tx ${executed.signature})`);
    }

    // Ultra handles submission/landing itself, so — unlike executeSwap
    // above — there's no confirmTransaction step here. The execute
    // response doesn't include the network fee, so read it back the same
    // retry-tolerant way as executeSwap does.
    const connection = new Connection(getRpcUrl(), "confirmed");
    const feeLamports = await readFeeLamports(connection, executed.signature);

    return {
        signature: executed.signature,
        outAmountRaw: executed.outputAmountResult ?? order.outAmount,
        feeLamports,
    };
}

// --- Trigger API (used for the take-profit sell order) ---

interface CreateOrderResponse {
    order: string; // Jupiter's order account/key
    transaction: string; // base64, unsigned
    requestId: string;
}

export async function createTriggerSellOrder(params: {
    keypair: Keypair;
    inputMint: string; // SOL
    outputMint: string; // USDC
    makingAmountRaw: string; // SOL being sold, raw lamports
    takingAmountRaw: string; // USDC to receive at target price, raw units
}): Promise<{ orderKey: string; txSignature: string }> {
    const owner = params.keypair.publicKey.toBase58();
    const created = await jupiterFetch<CreateOrderResponse>(`${JUPITER_API_BASE}/trigger/v1/createOrder`, {
        method: "POST",
        body: JSON.stringify({
            inputMint: params.inputMint,
            outputMint: params.outputMint,
            maker: owner,
            payer: owner,
            params: {
                makingAmount: params.makingAmountRaw,
                takingAmount: params.takingAmountRaw,
            },
            computeUnitPrice: "auto",
        }),
    });

    const tx = VersionedTransaction.deserialize(Buffer.from(created.transaction, "base64"));
    await tx.sign([params.keypair]);
    const signedTransaction = Buffer.from(tx.serialize()).toString("base64");

    const executed = await jupiterFetch<{ signature: string; status: string; error?: string }>(
        `${JUPITER_API_BASE}/trigger/v1/execute`,
        {
            method: "POST",
            body: JSON.stringify({ signedTransaction, requestId: created.requestId }),
        }
    );

    if (executed.status !== "Success") {
        throw new Error(`Failed to place trigger sell order: ${executed.error ?? "unknown error"}`);
    }

    return { orderKey: created.order, txSignature: executed.signature };
}

/**
 * Places a resting limit BUY (USDC -> SOL) through the same Trigger V1 API as the
 * sell orders. Jupiter escrows the USDC when the order is created and returns it
 * on cancel. `takingAmountRaw` encodes the limit price (usdc / sol).
 */
export async function createTriggerBuyOrder(params: {
    keypair: Keypair;
    usdcMint: string;
    solMint: string;
    makingAmountRaw: string; // USDC put up, raw units
    takingAmountRaw: string; // SOL to receive at the limit price, raw lamports
}): Promise<{ orderKey: string; txSignature: string }> {
    return createTriggerSellOrder({
        keypair: params.keypair,
        inputMint: params.usdcMint,
        outputMint: params.solMint,
        makingAmountRaw: params.makingAmountRaw,
        takingAmountRaw: params.takingAmountRaw,
    });
}

export interface TriggerOrderTrade {
    // Jupiter's history API returns BOTH a human-readable decimal string
    // (inputAmount/outputAmount/feeAmount) AND the raw atomic-unit string
    // (rawInputAmount/rawOutputAmount/rawFeeAmount) for the same value —
    // easy to miss since the decimal ones read like they could be raw.
    // Always use the raw* fields with fromRawAmount(); dividing the
    // already-decimal fields by 10**decimals a second time silently
    // produces a number that's off by a factor of 10**decimals (~10^9),
    // rounding every fill to $0.00 / 0 SOL sold instead of throwing.
    inputAmount: string;
    outputAmount: string;
    feeAmount: string;
    rawInputAmount: string;
    rawOutputAmount: string;
    rawFeeAmount: string;
    feeMint: string;
    txId: string;
    confirmedAt: string;
}

export interface TriggerOrder {
    orderKey: string;
    status: "Open" | "Completed" | "Cancelled" | string;
    makingAmount: string;
    takingAmount: string;
    rawMakingAmount: string;
    rawTakingAmount: string;
    remainingMakingAmount: string;
    trades: TriggerOrderTrade[];
}

interface GetTriggerOrdersResponse {
    orders: TriggerOrder[];
    totalPages: number;
    page: number;
}

// The DCA, ladder, limit-buy, Eva and GEOD checks often ask for the same lists seconds apart. One answer is shared for
// a short while, and reads are spaced out, so Jupiter's per-minute limit is hit far less often.
const ORDERS_TTL_MS = 20_000;
const ORDERS_GAP_MS = 1_500;
const ordersCache = new Map<string, { at: number; value: Promise<unknown> }>();
let ordersQueue: Promise<unknown> = Promise.resolve();
let lastOrdersReadAt = 0;

function forgetTriggerOrders(): void {
    ordersCache.clear();
}

function cached<T>(key: string, fresh: boolean, load: () => Promise<T>): Promise<T> {
    const hit = ordersCache.get(key);
    if (!fresh && hit && Date.now() - hit.at < ORDERS_TTL_MS) return hit.value as Promise<T>;
    const value = load();
    ordersCache.set(key, { at: Date.now(), value });
    value.catch(() => {
        if (ordersCache.get(key)?.value === value) ordersCache.delete(key); // never share a failure
    });
    return value;
}

function readOrdersPage(wallet: string, orderStatus: "active" | "history", page: number, source?: string): Promise<GetTriggerOrdersResponse> {
    const qs = new URLSearchParams({ user: wallet, orderStatus, page: String(page) });
    const run = async () => {
        const wait = lastOrdersReadAt + ORDERS_GAP_MS - Date.now();
        if (wait > 0) await sleep(wait);
        lastOrdersReadAt = Date.now();
        try {
            return await jupiterFetch<GetTriggerOrdersResponse>(`${JUPITER_API_BASE}/trigger/v1/getTriggerOrders?${qs.toString()}`, undefined, source);
        } finally {
            lastOrdersReadAt = Date.now(); // the gap counts from the end, so retries do not eat into it
        }
    };
    const next = ordersQueue.then(run, run);
    ordersQueue = next.catch(() => undefined);
    return next;
}

/**
 * Fetches every currently-active (Open) trigger order for a wallet, across
 * all pages (10 orders/page), in a bounded, small number of requests —
 * used to reconcile ALL open lots against Jupiter in one batched pass
 * instead of one lookup per lot. Keyed by orderKey for O(1) matching.
 * `fresh` skips the shared copy, for checks made right before or after touching an order.
 */
export async function getActiveTriggerOrders(wallet: string, opts: { source?: string; fresh?: boolean } = {}): Promise<Map<string, TriggerOrder>> {
    const all = await cached(`active|${wallet}`, opts.fresh === true, async () => {
        const byKey = new Map<string, TriggerOrder>();
        let page = 1;
        let totalPages = 1;
        do {
            const res = await readOrdersPage(wallet, "active", page, opts.source);
            for (const order of res.orders) byKey.set(order.orderKey, order);
            totalPages = res.totalPages || 1;
            page++;
        } while (page <= totalPages);
        return byKey;
    });
    return new Map(all);
}

/**
 * Looks up a single order's final state in the (paginated) history —
 * used only for orders that just dropped out of the active list, i.e.
 * actually need their fill/cancel details. NOT meant to be called per
 * lot on every run; see getActiveTriggerOrders for the batched check.
 */
export async function getHistoricalTriggerOrder(wallet: string, orderKey: string, source?: string): Promise<TriggerOrder | null> {
    let page = 1;
    let totalPages = 1;
    do {
        const res = await cached(`history|${wallet}|${page}`, false, () => readOrdersPage(wallet, "history", page, source));
        const found = res.orders.find((o) => o.orderKey === orderKey);
        if (found) return found;
        totalPages = res.totalPages || 1;
        page++;
    } while (page <= totalPages);
    return null;
}

// --- Price API (used only to compute target price / display, not for polling decisions) ---

/**
 * Generic single-mint USD price lookup — used by both the SOL and Eva
 * modules (getSolPriceUsd below just calls this with SOL_MINT). Price API
 * v2 was deprecated (Aug 2025) and stopped reliably returning data — v3
 * has a different response shape: no `data` wrapper, and the field is
 * `usdPrice` (number) instead of `price` (string).
 */
export async function getTokenPriceUsd(mint: string): Promise<number> {
    const res = await jupiterFetch<Record<string, { usdPrice: number }>>(
        `${JUPITER_API_BASE}/price/v3?ids=${mint}`
    );
    const entry = res[mint];
    if (!entry) throw new Error(`Jupiter price API returned no data for mint ${mint}`);
    return entry.usdPrice;
}

export async function getSolPriceUsd(): Promise<number> {
    return getTokenPriceUsd(SOL_MINT);
}


// --- Trigger V1: cancel (used only to migrate stuck V1 sell orders to V2) ---

/**
 * Cancels a V1 trigger order: Jupiter crafts the cancel tx, we sign it,
 * and /execute lands it. The order's remaining tokens go back to the
 * maker wallet. Throws unless Jupiter reports Success.
 */
export async function cancelTriggerV1Order(params: { keypair: Keypair; orderKey: string }): Promise<{ txSignature: string }> {
    const maker = params.keypair.publicKey.toBase58();
    const crafted = await jupiterFetch<{ transaction: string; requestId: string }>(`${JUPITER_API_BASE}/trigger/v1/cancelOrder`, {
        method: "POST",
        body: JSON.stringify({ maker, order: params.orderKey, computeUnitPrice: "auto" }),
    });
    const tx = VersionedTransaction.deserialize(Buffer.from(crafted.transaction, "base64"));
    await tx.sign([params.keypair]);
    const executed = await jupiterFetch<{ signature: string; status: string; error?: string }>(`${JUPITER_API_BASE}/trigger/v1/execute`, {
        method: "POST",
        body: JSON.stringify({ signedTransaction: Buffer.from(tx.serialize()).toString("base64"), requestId: crafted.requestId }),
    });
    if (executed.status !== "Success") {
        throw new Error(`Anularea ordinului V1 ${params.orderKey} a eșuat: ${executed.error ?? "eroare necunoscută"}`);
    }
    return { txSignature: executed.signature };
}

// --- Trigger V2 (USD-price triggers, Privy vault, JWT auth) ---
//
// Why V2: V1 orders for EVA were never filled by Jupiter's keepers even
// while the price sat well above target for hours (EVA's pool is thin and
// V1 keepers route through the classic engine that rejects EVA as
// TOKEN_NOT_TRADABLE — see the comment above getUltraOrder). V2 triggers
// on Jupiter's USD price and executes through the newer routing stack.
// Docs: https://developers.jup.ag/docs/trigger  (base: /trigger/v2)
// An x-api-key is REQUIRED on every V2 endpoint.

const TRIGGER_V2_BASE = `${JUPITER_API_BASE}/trigger/v2`;

function triggerV2ApiKey(): string {
    const key = process.env.JUPITER_API_KEY;
    if (!key) {
        throw new Error("JUPITER_API_KEY lipsește — Jupiter Trigger V2 cere cheie API (o generezi gratuit pe portal.jup.ag și o adaugi în Vercel).");
    }
    return key;
}

async function v2Fetch<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
    const headers: Record<string, string> = { "Content-Type": "application/json", "x-api-key": triggerV2ApiKey() };
    if (init.token) headers["Authorization"] = `Bearer ${init.token}`;
    const res = await fetchWithRateLimitRetry(`${TRIGGER_V2_BASE}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        /* non-JSON error body — keep the raw text for the message below */
    }
    if (!res.ok) {
        throw new Error(`Jupiter Trigger V2 (${res.status}) ${init.method ?? "GET"} ${path}: ${text.slice(0, 500)}`);
    }
    return json as T;
}

/** Ed25519-signs a UTF-8 message with the bot keypair (Node crypto, no extra dependency) and returns the base58 signature. */
function signMessageBase58(keypair: Keypair, message: string): string {
    const seed = Buffer.from(keypair.secretKey.slice(0, 32));
    // PKCS#8 wrapper around a raw 32-byte Ed25519 seed.
    const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
    const key = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
    return bs58.encode(ed25519Sign(null, Buffer.from(message, "utf8"), key));
}

/** Challenge/verify auth → 24h JWT. Nothing is moved by this; a leaked JWT can cancel/edit orders but never withdraw funds. */
export async function getTriggerV2Token(keypair: Keypair): Promise<string> {
    const walletPubkey = keypair.publicKey.toBase58();
    const { challenge } = await v2Fetch<{ challenge: string }>("/auth/challenge", {
        method: "POST",
        body: { walletPubkey, type: "message" },
    });
    const signature = signMessageBase58(keypair, challenge);
    // The docs show two slightly different verify bodies (with `walletPubkey`, or with `challenge`) —
    // send the first, and fall back to the second on a 4xx so either shape works.
    let verified: { token?: string };
    try {
        verified = await v2Fetch<{ token?: string }>("/auth/verify", { method: "POST", body: { type: "message", walletPubkey, signature } });
    } catch {
        verified = await v2Fetch<{ token?: string }>("/auth/verify", { method: "POST", body: { type: "message", walletPubkey, challenge, signature } });
    }
    if (!verified.token) throw new Error("Jupiter Trigger V2: autentificarea nu a întors un token.");
    return verified.token;
}

/** Makes sure the wallet's Privy vault exists (one-time registration). */
export async function ensureTriggerV2Vault(token: string): Promise<void> {
    try {
        await v2Fetch("/vault", { token });
    } catch {
        // First use: register is a GET per Jupiter's docs. 409 means the vault
        // already exists (e.g. GET /vault failed for another reason) — fine.
        try {
            await v2Fetch("/vault/register", { token });
        } catch (err) {
            if (!(err instanceof Error && err.message.includes("(409)"))) throw err;
        }
    }
}

/**
 * Places a single "sell when USD price is above X" order: crafts the
 * deposit (tokens move wallet → Privy vault), signs it, and creates the
 * order. A 200 means the deposit landed and the order is live.
 */
export async function createTriggerV2SellOrder(params: {
    keypair: Keypair;
    token: string;
    inputMint: string;
    outputMint: string;
    inputAmountRaw: string;
    triggerMint: string;
    triggerPriceUsd: number;
    slippageBps: number;
    expiresAtMs: number;
}): Promise<{ orderId: string; txSignature: string }> {
    const userPubkey = params.keypair.publicKey.toBase58();

    const deposit = await v2Fetch<{ requestId: string; transaction: string }>("/deposit/craft", {
        method: "POST",
        token: params.token,
        body: {
            inputMint: params.inputMint,
            outputMint: params.outputMint,
            userAddress: userPubkey,
            amount: params.inputAmountRaw,
            orderType: "price",
            orderSubType: "single",
        },
    });
    const tx = VersionedTransaction.deserialize(Buffer.from(deposit.transaction, "base64"));
    await tx.sign([params.keypair]);

    const order = await v2Fetch<{ id: string; txSignature: string; depositConfirmed?: boolean }>("/orders/price", {
        method: "POST",
        token: params.token,
        body: {
            orderType: "single",
            depositRequestId: deposit.requestId,
            depositSignedTx: Buffer.from(tx.serialize()).toString("base64"),
            userPubkey,
            inputMint: params.inputMint,
            outputMint: params.outputMint,
            inputAmount: params.inputAmountRaw,
            triggerMint: params.triggerMint,
            triggerCondition: "above",
            triggerPriceUsd: params.triggerPriceUsd,
            slippageBps: params.slippageBps,
            expiresAt: params.expiresAtMs,
        },
    });
    if (!order.id) throw new Error("Jupiter Trigger V2: crearea ordinului nu a întors un id.");
    return { orderId: order.id, txSignature: order.txSignature };
}

export interface TriggerV2Event {
    type: string; // "deposit" | "fill" | "withdrawal" | "cancelled" | "expired"
    timestamp: number; // ms
    state?: string;
    txSignature?: string;
    mint?: string;
    amount?: string;
    outputMint?: string;
    outputAmount?: string;
}

export interface TriggerV2Order {
    id: string;
    orderState: string; // pending | open | executing | filled | pending_withdraw | cancelled | expired | failed
    rawState?: string;
    expiresAt?: number;
    initialInputAmount?: string;
    remainingInputAmount?: string;
    triggerPriceUsd?: number;
    triggeredAt?: number;
    outputAmount?: string;
    inputUsed?: string;
    events?: TriggerV2Event[];
}

/** All V2 price orders in the given bucket ("active" or "past"), paged 100 at a time (bounded to 10 pages). */
export async function getTriggerV2Orders(token: string, state: "active" | "past"): Promise<TriggerV2Order[]> {
    const all: TriggerV2Order[] = [];
    for (let page = 0; page < 10; page++) {
        const qs = new URLSearchParams({ state, limit: "100", offset: String(page * 100) });
        const res = await v2Fetch<{ orders: TriggerV2Order[]; pagination?: { total: number } }>(`/orders/history?${qs.toString()}`, { token });
        all.push(...res.orders);
        if (res.orders.length < 100) break;
        await sleep(1100);
    }
    return all;
}

/** Edits an open V2 single price order in place (no new deposit needed) — used to widen slippage on an order whose fills keep failing. */
export async function updateTriggerV2OrderSlippage(token: string, orderId: string, slippageBps: number): Promise<void> {
    await v2Fetch(`/orders/price/${orderId}`, { method: "PATCH", token, body: { orderType: "single", slippageBps } });
}

/**
 * Cancels an open V2 price order: step 1 returns an unsigned withdrawal tx (vault → wallet),
 * step 2 sends it back signed. The EVA returns to the bot wallet once it confirms on-chain.
 */
export async function cancelTriggerV2Order(params: { keypair: Keypair; token: string; orderId: string }): Promise<{ txSignature?: string }> {
    const cancel = await v2Fetch<{ id: string; transaction: string; requestId: string }>(`/orders/price/cancel/${params.orderId}`, {
        method: "POST",
        token: params.token,
    });
    const tx = VersionedTransaction.deserialize(Buffer.from(cancel.transaction, "base64"));
    await tx.sign([params.keypair]);
    return v2Fetch<{ id: string; txSignature?: string }>(`/orders/price/confirm-cancel/${params.orderId}`, {
        method: "POST",
        token: params.token,
        body: { signedTransaction: Buffer.from(tx.serialize()).toString("base64"), cancelRequestId: cancel.requestId },
    });
}
