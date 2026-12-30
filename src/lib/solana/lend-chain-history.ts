import "server-only";
import { unstable_cache } from "next/cache";
import { Connection, PublicKey } from "@solana/web3.js";
import { getRpcUrl } from "./wallet";
import { collectSignatures, orderCandidates, SIG_PAGE } from "./lend-chain-scan";

/**
 * Jupiter Lend history read straight from the Solana chain, to complete Fluid's indexer history (which can lag or stop).
 *
 * How a Lend operation is recognised: a transaction of the wallet whose program logs invoke one of the Lend programs.
 * The Lend programs are learned from two transactions Fluid already lists for the position (a deposit and a payback):
 * the programs that appear in both, minus the generic ones (system, token, ATA, compute budget, memo). The
 * JUPITER_LEND_PROGRAMS env var (comma-separated) can add to that list.
 *
 * Amounts: the wallet's own balance change in the transaction — SOL (network fee and token-account rent taken out)
 * and USDC. SOL in = a collateral deposit, USDC out = a payback, USDC in = a borrow, SOL back = a withdrawal.
 * Parsed transactions never change, so each one is cached forever once read.
 */

const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const ATA = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const MEMO = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const GENERIC = new Set([SYSTEM, TOKEN, TOKEN_2022, ATA, COMPUTE_BUDGET, MEMO]);
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TOKEN_ACCOUNT_RENT_SOL = 0.00203928;
const FOREVER = 60 * 60 * 24 * 365;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isRateLimit = (err: unknown) => /429|too many requests|rate.?limit/i.test(err instanceof Error ? err.message : String(err));

/** RPC call that waits and tries again when the node answers 429 (free plans allow only a few requests per second). */
async function rpc<T>(fn: () => Promise<T>): Promise<T> {
    const waits = [700, 1500, 3000];
    for (let i = 0; ; i++) {
        try {
            return await fn();
        } catch (err) {
            if (!isRateLimit(err) || i >= waits.length) throw err;
            await sleep(waits[i]);
        }
    }
}

/** unstable_cache that falls back to a plain call if the cache cannot be used here (never lets caching break the page). */
async function memo<T>(key: string[], seconds: number, fn: () => Promise<T>): Promise<T> {
    try {
        return await unstable_cache(fn, key, { revalidate: seconds })();
    } catch (err) {
        if (err && typeof err === "object" && "digest" in err && String((err as { digest?: unknown }).digest).startsWith("NEXT_")) throw err;
        return fn();
    }
}

function invokedPrograms(logs: string[] | null | undefined): Set<string> {
    const out = new Set<string>();
    for (const l of logs ?? []) {
        const m = /^Program (\w+) invoke \[\d+\]$/.exec(l);
        if (m) out.add(m[1]);
    }
    return out;
}

/** The Lend programs: those invoked by BOTH known Lend transactions (minus generic ones), plus any from the env var. */
async function lendPrograms(connection: Connection, knownSigs: string[]): Promise<string[]> {
    const extra = (process.env.JUPITER_LEND_PROGRAMS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const sigs = knownSigs.slice(0, 2);
    if (sigs.length < 2) return extra;
    const learned = await memo(["lend-programs-v1", ...sigs], 30 * 24 * 3600, async () => {
        const sets: Set<string>[] = [];
        for (const s of sigs) {
            const tx = await rpc(() => connection.getParsedTransaction(s, { maxSupportedTransactionVersion: 1 as 0, commitment: "confirmed" }));
            if (!tx?.meta) throw new Error(`Tranzacția ${s} nu a putut fi citită de pe lanț`);
            sets.push(invokedPrograms(tx.meta.logMessages));
        }
        return [...sets[0]].filter((p) => !GENERIC.has(p) && sets[1].has(p));
    });
    return Array.from(new Set([...learned, ...extra]));
}

export interface ChainLendTx {
    signature: string;
    at: string; // ISO
    wallet: string;
    solDelta: number; // wallet's SOL change (fee and token-account rent removed); − = deposited
    usdcDelta: number; // wallet's USDC change; − = paid back
    mints: string[]; // every token mint the transaction touches — tells which vault it belongs to
}

type Parsed = { lend: false } | ({ lend: true } & ChainLendTx);

async function parseTx(connection: Connection, signature: string, wallet: string, programs: string[], atIso: string): Promise<Parsed> {
    const tx = await rpc(() => connection.getParsedTransaction(signature, { maxSupportedTransactionVersion: 1 as 0, commitment: "confirmed" }));
    if (!tx?.meta) throw new Error(`Tranzacția ${signature} nu a putut fi citită`);
    const meta = tx.meta;
    if (meta.err) return { lend: false };
    const invoked = invokedPrograms(meta.logMessages);
    if (!programs.some((p) => invoked.has(p))) return { lend: false };

    const keys = tx.transaction.message.accountKeys;
    const idx = keys.findIndex((k) => k.pubkey.toBase58() === wallet);
    let sol = idx >= 0 ? (Number(meta.postBalances[idx]) - Number(meta.preBalances[idx])) / 1e9 : 0;
    if (keys[0]?.pubkey.toBase58() === wallet) sol += Number(meta.fee) / 1e9; // the wallet paid the network fee

    const mine = (list: typeof meta.preTokenBalances) => (list ?? []).filter((b) => b.owner === wallet);
    const pre = mine(meta.preTokenBalances);
    const post = mine(meta.postTokenBalances);
    const amountOf = (list: typeof pre, mint: string) => list.filter((b) => b.mint === mint).reduce((a, b) => a + Number(b.uiTokenAmount.uiAmountString ?? 0), 0);
    const preIdx = new Set(pre.map((b) => b.accountIndex));
    const postIdx = new Set(post.map((b) => b.accountIndex));
    const created = post.filter((b) => !preIdx.has(b.accountIndex)).length;
    const closed = pre.filter((b) => !postIdx.has(b.accountIndex)).length;

    // Wrapped SOL counts as SOL; token-account rent paid/returned is not part of the deposit.
    sol += amountOf(post, WSOL_MINT) - amountOf(pre, WSOL_MINT);
    sol += (created - closed) * TOKEN_ACCOUNT_RENT_SOL;
    const usdc = amountOf(post, USDC_MINT) - amountOf(pre, USDC_MINT);
    const mints = Array.from(new Set([...(meta.preTokenBalances ?? []), ...(meta.postTokenBalances ?? [])].map((b) => b.mint)));
    return { lend: true, signature, at: atIso, wallet, solDelta: sol, usdcDelta: usdc, mints };
}

export interface ChainScan {
    txs: ChainLendTx[];
    /** Transactions that could not be read (usually the RPC node's rate limit) and are tried again on the next visit. */
    failed: number;
    /** Set when the whole scan could not run. */
    error: string | null;
    /** True when a wallet has more transactions than the scan reads back to the cut-off date: older Lend operations may be missing. */
    incomplete: boolean;
}

/**
 * Lend transactions of `wallets` newer than `sinceMs` that are not in `known` (what Fluid already lists).
 * `calibration` = signatures Fluid lists for this position (needs a deposit and a payback) used to learn the programs.
 * Requests are paced and retried on 429; a transaction that still fails is counted in `failed` (never cached, so the next visit retries it).
 */
export async function chainLendTransactions(wallets: string[], known: Set<string>, calibration: string[], sinceMs: number): Promise<ChainScan> {
    const out: ChainLendTx[] = [];
    let failed = 0;
    let incomplete = false;
    try {
        const connection = new Connection(getRpcUrl(), { commitment: "confirmed", disableRetryOnRateLimit: true });
        const programs = await lendPrograms(connection, calibration);
        if (programs.length === 0) return { txs: out, failed, error: null, incomplete };
        const seen = new Set<string>();
        const deadline = Date.now() + 12_000; // stop reading after 12 s so a slow or limited node can never stall the page
        for (const wallet of wallets) {
            // Every page back to the cut-off date (not just the latest 100): a busy wallet would otherwise push older Lend operations out of view.
            const key = new PublicKey(wallet);
            const { sigs, complete } = await collectSignatures(
                (before) =>
                    // The cache stores JSON, and web3.js v3 returns bigint fields (slot, blockTime): keep only plain values.
                    memo(["lend-sigs-v3", wallet, before ?? "", String(SIG_PAGE)], 60, async () => {
                        const page = await rpc(() => connection.getSignaturesForAddress(key, { limit: SIG_PAGE, before }));
                        return page.map((s) => ({ signature: String(s.signature), blockTime: s.blockTime == null ? null : Number(s.blockTime), err: s.err ? 1 : null }));
                    }),
                sinceMs
            );
            if (!complete) incomplete = true;
            const candidates = sigs.filter((s) => !s.err && !known.has(s.signature) && !seen.has(s.signature) && s.blockTime != null && Number(s.blockTime) * 1000 >= sinceMs);
            const fresh = orderCandidates(candidates).slice(0, 400);
            for (const s of fresh) {
                seen.add(s.signature);
                const at = new Date(Number(s.blockTime) * 1000).toISOString();
                if (Date.now() > deadline) {
                    failed++;
                    continue;
                }
                try {
                    const parsed = await memo(["lend-chain-tx-v2", s.signature, wallet, programs.join(",")], FOREVER, async () => {
                        await sleep(150); // only runs on a cache miss: keeps a first scan under the node's request limit
                        return parseTx(connection, s.signature, wallet, programs, at);
                    });
                    if (parsed.lend) out.push(parsed);
                } catch (err) {
                    failed++;
                    console.warn("[lend-chain] could not read", s.signature, (err as Error).message);
                }
            }
        }
    } catch (err) {
        console.warn("[lend-chain] scan failed:", (err as Error).message);
        return { txs: out.sort((a, b) => (a.at < b.at ? 1 : -1)), failed, error: (err as Error).message, incomplete };
    }
    return { txs: out.sort((a, b) => (a.at < b.at ? 1 : -1)), failed, error: null, incomplete };
}

/** SOL price (USD) at the minute of a transaction, from Binance 1-minute candles. Null when unavailable. */
export async function solPriceAt(ms: number): Promise<number | null> {
    const minute = Math.floor(ms / 60_000) * 60_000;
    try {
        return await memo(["sol-px-1m-v1", String(minute)], FOREVER, async () => {
            for (const host of ["https://data-api.binance.vision", "https://api.binance.com"]) {
                try {
                    const res = await fetch(`${host}/api/v3/klines?symbol=SOLUSDT&interval=1m&startTime=${minute}&limit=1`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
                    if (!res.ok) continue;
                    const rows = (await res.json()) as unknown[][];
                    const close = Number(rows?.[0]?.[4]);
                    if (close > 0) return close;
                } catch {
                    /* try the next host */
                }
            }
            throw new Error("no SOL price");
        });
    } catch (err) {
        if (err && typeof err === "object" && "digest" in err && String((err as { digest?: unknown }).digest).startsWith("NEXT_")) throw err;
        return null;
    }
}
