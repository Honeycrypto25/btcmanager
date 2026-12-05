import "server-only";
import { Contract, formatUnits, type JsonRpcProvider, type Wallet } from "ethers";
import { db } from "@/lib/db";
import * as base from "@/lib/evm/oneinch";
import * as baseWallet from "@/lib/evm/wallet";
import * as baseConst from "@/lib/evm/constants";
import { cancelEvmLimitBuy } from "@/lib/evm/limit-buy";
import * as bnb from "@/lib/bnb/oneinch";
import * as bnbWallet from "@/lib/bnb/wallet";
import * as bnbConst from "@/lib/bnb/constants";

/**
 * Staged wind-down of the Base (ETH) and BNB bots: (1) disable bot + sweep,
 * (2) cancel open orders, (3) sell everything to a stablecoin. Each step is
 * its own call so the UI can preview and ask for confirmation before it.
 *
 * Only touches the chain the bot runs on. Polygon uses the same key but is a
 * different chain, so nothing here can affect it. Native gas (ETH/BNB) is
 * kept as a reserve and never swapped below it.
 */
export type WindDownChain = "base" | "bnb";

const ERC20_ABI = ["function balanceOf(address owner) view returns (uint256)"];
const WRAP_ABI = ["function deposit() payable"];

export interface ChainCfg {
    chainId: number;
    label: string;
    nativeSymbol: string;
    wrappedSymbol: string;
    stableSymbol: string;
    wrapped: string;
    stable: string;
    stableDecimals: number;
    defaultReserve: number;
    explorerTx: string;
    provider: () => JsonRpcProvider;
    wallet: () => Wallet;
    price: () => Promise<number>;
    swap: (w: Wallet, p: { srcToken: string; dstToken: string; amountRaw: bigint; slippageBps: number }) => Promise<{ txHash: string; dstAmountRaw: string }>;
    cancel: (w: Wallet, hash: string) => Promise<{ txHash: string }>;
    active: (addr: string) => Promise<Map<string, unknown>>;
}

export const CFG: Record<WindDownChain, ChainCfg> = {
    base: {
        chainId: baseConst.BASE_CHAIN_ID,
        label: "Base (ETH)",
        nativeSymbol: "ETH",
        wrappedSymbol: "WETH",
        stableSymbol: "USDC",
        wrapped: baseConst.WETH_ADDRESS,
        stable: baseConst.USDC_ADDRESS,
        stableDecimals: baseConst.USDC_DECIMALS,
        defaultReserve: 0.0005,
        explorerTx: "https://basescan.org/tx/",
        provider: baseWallet.getProvider,
        wallet: baseWallet.loadConnectedBotWallet,
        price: base.getWethPriceUsd,
        swap: base.executeSwap,
        cancel: base.cancelLimitOrder,
        active: base.getActiveOrders,
    },
    bnb: {
        chainId: bnbConst.BNB_CHAIN_ID,
        label: "BNB Chain",
        nativeSymbol: "BNB",
        wrappedSymbol: "WBNB",
        stableSymbol: "USDT",
        wrapped: bnbConst.WBNB_ADDRESS,
        stable: bnbConst.USDT_ADDRESS,
        stableDecimals: bnbConst.USDT_DECIMALS,
        defaultReserve: 0.004,
        explorerTx: "https://bscscan.com/tx/",
        provider: bnbWallet.getProvider,
        wallet: bnbWallet.loadConnectedBotWallet,
        price: bnb.getBnbPriceUsd,
        swap: bnb.executeSwap,
        cancel: bnb.cancelLimitOrder,
        active: bnb.getActiveOrders,
    },
};

export interface WindDownOrder {
    id: string;
    kind: "SELL" | "BUY";
    hash: string;
    usd: number | null;
    live: boolean | null; // null = could not check the orderbook
}

export interface WindDownPreview {
    chain: WindDownChain;
    label: string;
    address: string;
    nativeSymbol: string;
    wrappedSymbol: string;
    stableSymbol: string;
    native: number;
    wrapped: number;
    stable: number;
    priceUsd: number | null;
    gasReserve: number;
    settings: { exists: boolean; enabled: boolean; sweepEnabled: boolean };
    orders: WindDownOrder[];
    pendingLotsWithoutOrder: number;
    sellableUsd: number | null;
    warnings: string[];
}

export async function balances(cfg: ChainCfg, address: string) {
    const provider = cfg.provider();
    const [nativeRaw, wrappedRaw, stableRaw] = await Promise.all([
        provider.getBalance(address),
        new Contract(cfg.wrapped, ERC20_ABI, provider).balanceOf(address) as Promise<bigint>,
        new Contract(cfg.stable, ERC20_ABI, provider).balanceOf(address) as Promise<bigint>,
    ]);
    return {
        nativeRaw,
        wrappedRaw,
        stableRaw,
        native: Number(formatUnits(nativeRaw, 18)),
        wrapped: Number(formatUnits(wrappedRaw, 18)),
        stable: Number(formatUnits(stableRaw, cfg.stableDecimals)),
    };
}

async function loadOrders(chain: WindDownChain, userId: string, address: string, cfg: ChainCfg) {
    let active: Map<string, unknown> | null = null;
    try {
        active = await cfg.active(address);
    } catch {
        active = null;
    }
    const orders: WindDownOrder[] = [];
    let pendingLotsWithoutOrder = 0;
    if (chain === "base") {
        const lots = await db.evmLot.findMany({ where: { userId, status: { in: ["OPEN", "PENDING_SELL_ORDER"] } } });
        for (const l of lots) {
            if (l.oneInchOrderHash && l.status === "OPEN") {
                orders.push({ id: l.id, kind: "SELL", hash: l.oneInchOrderHash, usd: l.targetPriceUsd && l.sellAmountWethPlanned ? Number(l.targetPriceUsd) * Number(l.sellAmountWethPlanned) : null, live: active ? active.has(l.oneInchOrderHash) : null });
            } else pendingLotsWithoutOrder++;
        }
        const buys = await db.evmBuyOrder.findMany({ where: { userId, status: "OPEN" } });
        for (const b of buys) orders.push({ id: b.id, kind: "BUY", hash: b.oneInchOrderHash, usd: Number(b.amountUsd), live: active ? active.has(b.oneInchOrderHash) : null });
    } else {
        const lots = await db.bnbLot.findMany({ where: { userId, status: { in: ["OPEN", "PENDING_SELL_ORDER"] } } });
        for (const l of lots) {
            if (l.oneInchOrderHash && l.status === "OPEN") {
                orders.push({ id: l.id, kind: "SELL", hash: l.oneInchOrderHash, usd: null, live: active ? active.has(l.oneInchOrderHash) : null });
            } else pendingLotsWithoutOrder++;
        }
    }
    return { orders, pendingLotsWithoutOrder };
}

export async function getWindDownPreview(chain: WindDownChain, userId: string): Promise<WindDownPreview> {
    const cfg = CFG[chain];
    const warnings: string[] = [];
    const wallet = cfg.wallet();
    const address = await wallet.getAddress();
    const bal = await balances(cfg, address);
    let priceUsd: number | null = null;
    try {
        priceUsd = await cfg.price();
    } catch {
        warnings.push("Nu am putut citi prețul curent de la 1inch.");
    }
    const s = chain === "base" ? await db.evmSettings.findUnique({ where: { userId } }) : await db.bnbSettings.findUnique({ where: { userId } });
    const { orders, pendingLotsWithoutOrder } = await loadOrders(chain, userId, address, cfg);
    if (orders.some((o) => o.live === null)) warnings.push("Nu am putut verifica orderbook-ul 1inch; starea ordinelor e necunoscută.");
    const gasReserve = cfg.defaultReserve;
    const sellableNative = Math.max(0, bal.native - gasReserve);
    return {
        chain,
        label: cfg.label,
        address,
        nativeSymbol: cfg.nativeSymbol,
        wrappedSymbol: cfg.wrappedSymbol,
        stableSymbol: cfg.stableSymbol,
        native: bal.native,
        wrapped: bal.wrapped,
        stable: bal.stable,
        priceUsd,
        gasReserve,
        settings: { exists: !!s, enabled: !!s?.enabled, sweepEnabled: !!s?.sweepEnabled },
        orders,
        pendingLotsWithoutOrder,
        sellableUsd: priceUsd !== null ? (bal.wrapped + sellableNative) * priceUsd : null,
        warnings,
    };
}

/** Step 1: switch off the daily buys and the monthly sweep. Reversible from the settings form. */
export async function windDownDisable(chain: WindDownChain, userId: string): Promise<string[]> {
    if (chain === "base") {
        await db.evmSettings.updateMany({ where: { userId }, data: { enabled: false, sweepEnabled: false } });
    } else {
        await db.bnbSettings.updateMany({ where: { userId }, data: { enabled: false, sweepEnabled: false } });
    }
    return [`Bot dezactivat și retragere lunară oprită (${CFG[chain].label}).`];
}

/** Step 2: cancel every live order on-chain (costs a little native gas each) and mark it cancelled. */
export async function windDownCancelOrders(chain: WindDownChain, userId: string): Promise<string[]> {
    const cfg = CFG[chain];
    const log: string[] = [];
    const wallet = cfg.wallet();
    const address = await wallet.getAddress();
    const { orders } = await loadOrders(chain, userId, address, cfg);
    if (orders.length === 0) return ["Nu există ordine deschise de anulat."];
    // Each cancel is an on-chain tx that waits for confirmation; many in one request can hit the serverless time limit.
    // So do a small batch per click and say how many are left.
    const BATCH = 10;
    let processed = 0;
    for (const o of orders) {
        if (o.live !== false && processed >= BATCH) continue;
        if (o.live !== false) processed++;
        const tag = `${o.kind === "SELL" ? "Vânzare" : "Cumpărare"} ${o.hash.slice(0, 10)}…`;
        if (o.live === false) {
            log.push(`${tag}: nu mai e activ în orderbook (executat/expirat), îl las pe sincronizarea normală.`);
            continue;
        }
        try {
            if (o.kind === "BUY") {
                await cancelEvmLimitBuy(userId, o.id);
            } else {
                await cfg.cancel(wallet, o.hash);
                const now = new Date();
                if (chain === "base") {
                    const lot = await db.evmLot.findUnique({ where: { id: o.id } });
                    await db.evmLot.update({ where: { id: o.id }, data: { status: "CANCELLED", wethRemaining: lot?.wethAcquired ?? 0, lastCheckedAt: now, notes: "Anulat la închiderea botului." } });
                } else {
                    const lot = await db.bnbLot.findUnique({ where: { id: o.id } });
                    await db.bnbLot.update({ where: { id: o.id }, data: { status: "CANCELLED", bnbRemaining: lot?.bnbAcquired ?? 0, lastCheckedAt: now, notes: "Anulat la închiderea botului." } });
                }
            }
            log.push(`${tag}: anulat.`);
        } catch (e) {
            log.push(`${tag}: EȘUAT — ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    const left = orders.filter((o) => o.live !== false).length - processed;
    if (left > 0) log.push(`Au mai rămas ${left} ordine active — apasă din nou „Execută” la pasul 2.`);
    return log;
}

/** Step 3: wrap native above the gas reserve (optional) and swap all wrapped token to the stablecoin. */
export async function windDownSell(chain: WindDownChain, userId: string, opts: { includeNative: boolean; gasReserve: number }): Promise<string[]> {
    const cfg = CFG[chain];
    const log: string[] = [];
    const wallet = cfg.wallet();
    const address = await wallet.getAddress();

    const { orders } = await loadOrders(chain, userId, address, cfg);
    if (orders.some((o) => o.live !== false)) {
        throw new Error("Mai există ordine deschise. Anulează-le întâi (pasul 2), altfel tokenii sunt rezervați de ele.");
    }

    const reserve = Math.max(opts.gasReserve, cfg.defaultReserve / 2);
    const slippageBps = (chain === "base"
        ? (await db.evmSettings.findUnique({ where: { userId } }))?.slippageBps
        : (await db.bnbSettings.findUnique({ where: { userId } }))?.slippageBps) ?? 300;

    let bal = await balances(cfg, address);
    if (opts.includeNative) {
        const toWrap = bal.native - reserve;
        if (toWrap > reserve / 5) {
            const wei = bal.nativeRaw - BigInt(Math.floor(reserve * 1e18));
            const tx = await new Contract(cfg.wrapped, WRAP_ABI, wallet).deposit({ value: wei });
            await tx.wait();
            log.push(`Convertit ${toWrap.toFixed(6)} ${cfg.nativeSymbol} în ${cfg.wrappedSymbol} (păstrat ${reserve} ${cfg.nativeSymbol} pentru taxe). ${cfg.explorerTx}${tx.hash}`);
            bal = await balances(cfg, address);
        } else {
            log.push(`${cfg.nativeSymbol} nativ sub rezerva de taxe, nu l-am atins.`);
        }
    }

    if (bal.wrappedRaw === 0n) return [...log, `Nu ai ${cfg.wrappedSymbol} de vândut.`];
    const price = await cfg.price();
    if (bal.wrapped * price < 1) return [...log, `Valoare sub $1, nu merită vândut.`];

    const res = await cfg.swap(wallet, { srcToken: cfg.wrapped, dstToken: cfg.stable, amountRaw: bal.wrappedRaw, slippageBps });
    const got = Number(formatUnits(res.dstAmountRaw, cfg.stableDecimals));
    log.push(`Vândut ${bal.wrapped.toFixed(6)} ${cfg.wrappedSymbol} → ~${got.toFixed(2)} ${cfg.stableSymbol}. ${cfg.explorerTx}${res.txHash}`);
    return log;
}
