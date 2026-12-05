import { countingOneInchConnector, oneInchBucket, trackApiCall } from "@/lib/api-usage";
import "server-only";
import { Contract, MaxUint256, parseUnits, formatUnits, type Wallet } from "ethers";
import {
    Sdk,
    Api,
    MakerTraits,
    Address as OneInchAddress,
    randBigInt,
    FetchProviderConnector,
    CursorPager,
    getLimitOrderContract,
    type LimitOrderApiItem,
} from "@1inch/limit-order-sdk";
import { UINT_40_MAX } from "@1inch/byte-utils";
import {
    AGGREGATION_ROUTER_V6,
    BNB_CHAIN_ID,
    ONEINCH_SWAP_API_BASE,
    USDT_ADDRESS,
    USDT_DECIMALS,
    WBNB_ADDRESS,
} from "./constants";

const ERC20_ABI = [
    "function balanceOf(address owner) view returns (uint256)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function transfer(address to, uint256 amount) returns (bool)",
];

function apiKey(): string {
    const key = process.env.ONEINCH_API_KEY;
    if (!key) throw new Error("ONEINCH_API_KEY is not set. Get one at https://portal.1inch.dev/ and add it in Vercel env vars.");
    return key;
}

function sdk(): Sdk {
    return new Sdk({ authKey: apiKey(), networkId: BNB_CHAIN_ID, httpConnector: countingOneInchConnector(new FetchProviderConnector()) });
}

async function oneinchFetch<T>(url: string): Promise<T> {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey()}`, Accept: "application/json" } });
    await trackApiCall("1inch", oneInchBucket(url), res.status);
    const body = await res.json();
    if (!res.ok) {
        throw new Error(`1inch API error (${res.status}) on ${url}: ${JSON.stringify(body)}`);
    }
    return body as T;
}

/**
 * Approves `spender` to move `token` on the wallet's behalf, but only if
 * the current allowance is insufficient — a one-time, effectively-forever
 * approval (max uint256) rather than a fresh approve() every trade. ERC-20s
 * need this ahead of any contract pulling tokens from the wallet; Solana's
 * native-transfer model has no equivalent step.
 */
async function ensureAllowance(wallet: Wallet, tokenAddress: string, spender: string, amountNeeded: bigint): Promise<void> {
    const token = new Contract(tokenAddress, ERC20_ABI, wallet);
    const current: bigint = await token.allowance(await wallet.getAddress(), spender);
    if (current >= amountNeeded) return;
    const tx = await token.approve(spender, MaxUint256);
    await tx.wait();
}

// --- Classic Swap API (used for the daily buy) ---

interface QuoteResponse {
    dstAmount: string;
}

interface SwapResponse {
    dstAmount: string;
    tx: { from: string; to: string; data: string; value: string; gas: number; gasPrice: string };
}

/** Derived from a real swap quote (1 WBNB -> USDT) rather than a separate spot-price endpoint, so it reflects what the bot would actually get. */
export async function getBnbPriceUsd(): Promise<number> {
    const oneWeth = parseUnits("1", 18).toString();
    const qs = new URLSearchParams({ src: WBNB_ADDRESS, dst: USDT_ADDRESS, amount: oneWeth });
    const res = await oneinchFetch<QuoteResponse>(`${ONEINCH_SWAP_API_BASE}/${BNB_CHAIN_ID}/quote?${qs.toString()}`);
    return Number(formatUnits(res.dstAmount, USDT_DECIMALS));
}

/** Builds, signs (by sending the returned tx) and confirms a swap. Returns the tx hash, gas paid (in BNB), and the destination amount received. */
export async function executeSwap(wallet: Wallet, params: {
    srcToken: string;
    dstToken: string;
    amountRaw: bigint;
    slippageBps: number;
}): Promise<{ txHash: string; feeBnb: number; dstAmountRaw: string }> {
    const from = await wallet.getAddress();
    await ensureAllowance(wallet, params.srcToken, AGGREGATION_ROUTER_V6, params.amountRaw);

    const qs = new URLSearchParams({
        src: params.srcToken,
        dst: params.dstToken,
        amount: params.amountRaw.toString(),
        from,
        slippage: String(params.slippageBps / 100), // 1inch takes slippage as a percent, e.g. 0.5 for 0.5%
        disableEstimate: "true",
    });
    // The quote is requested with disableEstimate, so 1inch doesn't simulate it:
    // a route that no longer works would be mined as a reverted tx and burn
    // gas. Simulate it locally first (estimateGas throws on revert) and, if it
    // fails, retry with a fresh quote/route before giving up. Nothing is sent
    // — and no gas is spent — unless the simulation passes.
    // A swap can still revert on-chain after passing the simulation (price/route moved in between).
    // A reverted tx moves no funds (only a little gas), so it is safe to retry with a fresh quote.
    const MAX_ATTEMPTS = 4;
    let lastReason = "";
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const candidate = await oneinchFetch<SwapResponse>(`${ONEINCH_SWAP_API_BASE}/${BNB_CHAIN_ID}/swap?${qs.toString()}`);
        try {
            await wallet.estimateGas({
                to: candidate.tx.to,
                data: candidate.tx.data,
                value: BigInt(candidate.tx.value),
            });
        } catch (err) {
            lastReason = err instanceof Error ? err.message.slice(0, 200) : String(err);
            if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1500));
            continue;
        }

        try {
            const sent = await wallet.sendTransaction({
                to: candidate.tx.to,
                data: candidate.tx.data,
                value: BigInt(candidate.tx.value),
            });
            const receipt = await sent.wait();
            if (receipt && receipt.status === 1) {
                const feeBnb = Number(formatUnits(receipt.gasUsed * receipt.gasPrice, 18));
                return { txHash: sent.hash, feeBnb, dstAmountRaw: candidate.dstAmount };
            }
            lastReason = `reverted on-chain (${sent.hash})`;
        } catch (err) {
            // Only a revert is safe to retry; anything else (network error, etc.) could mean the tx went through.
            if ((err as { code?: string }).code !== "CALL_EXCEPTION") throw err;
            const hash = (err as { receipt?: { hash?: string } }).receipt?.hash ?? "";
            lastReason = `reverted on-chain ${hash}`.trim();
        }
        if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`Swap failed after ${MAX_ATTEMPTS} attempts (nothing was swapped, only a little gas spent): ${lastReason}`);
}

// --- Limit Order Protocol v4 (used for the take-profit sell order) ---

/** Signs (gasless, off-chain) and submits a fill-or-kill limit order selling `makingAmountRaw` WBNB for `takingAmountRaw` USDT once a resolver takes it. */
export async function createTakeProfitSellOrder(wallet: Wallet, params: {
    makingAmountRaw: bigint;
    takingAmountRaw: bigint;
    expirationSeconds: number; // how far out the order is valid for, from now
}): Promise<{ orderHash: string }> {
    const maker = await wallet.getAddress();
    await ensureAllowance(wallet, WBNB_ADDRESS, getLimitOrderContract(BNB_CHAIN_ID), params.makingAmountRaw);

    const expiration = BigInt(Math.floor(Date.now() / 1000) + params.expirationSeconds);
    const makerTraits = MakerTraits.default()
        .withExpiration(expiration)
        .withNonce(randBigInt(UINT_40_MAX))
        .disablePartialFills()
        .disableMultipleFills();

    const client = sdk();
    const order = await client.createOrder(
        {
            makerAsset: new OneInchAddress(WBNB_ADDRESS),
            takerAsset: new OneInchAddress(USDT_ADDRESS),
            makingAmount: params.makingAmountRaw,
            takingAmount: params.takingAmountRaw,
            maker: new OneInchAddress(maker),
        },
        makerTraits
    );

    const typedData = order.getTypedData(BNB_CHAIN_ID);
    const signature = await wallet.signTypedData(typedData.domain, { Order: typedData.types.Order }, typedData.message);

    await client.submitOrder(order, signature);
    return { orderHash: order.getOrderHash(BNB_CHAIN_ID) };
}

/** Cancels a resting limit order on-chain (costs a little BNB gas): mirrors the Base/Polygon implementation. */
export async function cancelLimitOrder(wallet: Wallet, orderHash: string): Promise<{ txHash: string }> {
    const order = await getOrderByHash(orderHash);
    if (!order) throw new Error("Ordinul nu mai există în orderbook-ul 1inch (probabil s-a executat sau a expirat deja).");
    const contract = new Contract(getLimitOrderContract(BNB_CHAIN_ID), ["function cancelOrder(uint256 makerTraits, bytes32 orderHash) external"], wallet);
    const tx = await contract.cancelOrder(BigInt(order.data.makerTraits), orderHash);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) {
        throw new Error(`Anularea ordinului a eșuat on-chain (${tx.hash})`);
    }
    return { txHash: tx.hash };
}

function api(): Api {
    return new Api({ authKey: apiKey(), networkId: BNB_CHAIN_ID, httpConnector: countingOneInchConnector(new FetchProviderConnector()) });
}

/**
 * Fetches every currently-active (status=1, "valid") limit order for a
 * wallet, across all cursor pages — used to reconcile ALL open lots
 * against 1inch's orderbook in one batched pass instead of one lookup per
 * lot. Keyed by orderHash for O(1) matching. Mirrors getActiveTriggerOrders
 * on the Solana side.
 */
export async function getActiveOrders(makerAddress: string): Promise<Map<string, LimitOrderApiItem>> {
    const client = api();
    const byHash = new Map<string, LimitOrderApiItem>();
    let cursor: string | undefined;
    do {
        const pager = cursor ? new CursorPager({ limit: 100, cursor }) : new CursorPager({ limit: 100 });
        const res = await client.getOrdersByMaker(new OneInchAddress(makerAddress), { pager, statuses: [1] });
        for (const item of res.items) byHash.set(item.orderHash, item);
        cursor = res.meta.hasMore ? res.meta.nextCursor : undefined;
    } while (cursor);
    return byHash;
}

/**
 * Looks up a single order's current state — used only for orders that
 * just dropped out of the active list, i.e. actually need checking for a
 * fill or cancellation. Returns null if 1inch has no record of it (mirrors
 * getHistoricalTriggerOrder's null-on-not-found behavior).
 */
export async function getOrderByHash(orderHash: string): Promise<LimitOrderApiItem | null> {
    try {
        return await api().getOrderByHash(orderHash);
    } catch {
        return null;
    }
}
