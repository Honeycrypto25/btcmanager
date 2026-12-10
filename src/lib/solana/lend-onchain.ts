import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { getRpcUrl } from "./wallet";
import { USDC_MINT } from "./constants";

/**
 * On-chain cross-check for the loan transactions page. The page's history comes from Fluid's indexer, which can
 * lag (or miss a transaction); these helpers ask the Solana RPC directly, so each row can show whether the chain
 * confirms it and recent wallet transactions that Fluid has not listed yet can be shown too.
 */

export type ChainState = "finalized" | "confirmed" | "processed" | "failed" | "unknown";

/** Confirmation state of each signature straight from the RPC ("unknown" = the RPC could not be reached / does not know it). */
export async function chainStatuses(signatures: string[]): Promise<Record<string, ChainState>> {
    const out: Record<string, ChainState> = {};
    for (const s of signatures) out[s] = "unknown";
    if (!signatures.length) return out;
    try {
        const connection = new Connection(getRpcUrl(), "confirmed");
        for (let i = 0; i < signatures.length; i += 100) {
            const chunk = signatures.slice(i, i + 100);
            const { value } = await connection.getSignatureStatuses(chunk, { searchTransactionHistory: true });
            value.forEach((st, idx) => {
                if (!st) return;
                out[chunk[idx]] = st.err ? "failed" : ((st.confirmationStatus as ChainState | undefined) ?? "confirmed");
            });
        }
    } catch (err) {
        console.warn("[lend-onchain] status check failed:", (err as Error).message);
    }
    return out;
}

export interface ChainOnlyTx {
    signature: string;
    at: string; // ISO
    failed: boolean;
    wallet: string;
    solDelta: number; // wallet's SOL change (fee included)
    usdcDelta: number; // wallet's USDC change
}

/**
 * Recent transactions of the given wallets that are NOT in `known` (Fluid's list) and are newer than `sinceMs`.
 * Not filtered by program: it also lists ordinary transfers, so each one shows the wallet's SOL / USDC change.
 */
export interface ChainScan {
    txs: ChainOnlyTx[];
    /** One line per scanned wallet, so the page can show what was actually checked (and any error). */
    wallets: { wallet: string; seen: number; error: string | null }[];
}

export async function chainOnlyTransactions(wallets: string[], known: Set<string>, sinceMs: number): Promise<ChainScan> {
    const found: ChainOnlyTx[] = [];
    const scanned: ChainScan["wallets"] = [];
    const connection = new Connection(getRpcUrl(), "confirmed");
    for (const wallet of wallets) {
        try {
            const owner = new PublicKey(wallet);
            const sigs = await connection.getSignaturesForAddress(owner, { limit: 25 });
            scanned.push({ wallet, seen: sigs.length, error: null });
            const fresh = sigs.filter((s) => !known.has(s.signature) && s.blockTime != null && Number(s.blockTime) * 1000 >= sinceMs).slice(0, 12);
            for (const s of fresh) {
                const at = new Date(Number(s.blockTime) * 1000).toISOString();
                try {
                    const tx = await connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
                    const meta = tx?.meta;
                    let solDelta = 0;
                    let usdcDelta = 0;
                    if (tx && meta) {
                        const idx = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toBase58() === wallet);
                        if (idx >= 0) solDelta = (Number(meta.postBalances[idx]) - Number(meta.preBalances[idx])) / 1e9;
                        const sum = (list: typeof meta.preTokenBalances) =>
                            (list ?? []).filter((b) => b.owner === wallet && b.mint === USDC_MINT).reduce((a, b) => a + Number(b.uiTokenAmount.uiAmountString ?? 0), 0);
                        usdcDelta = sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
                    }
                    found.push({ signature: s.signature, at, failed: Boolean(s.err), wallet, solDelta, usdcDelta });
                } catch {
                    found.push({ signature: s.signature, at, failed: Boolean(s.err), wallet, solDelta: 0, usdcDelta: 0 });
                }
            }
        } catch (err) {
            console.warn("[lend-onchain] wallet scan failed:", (err as Error).message);
            scanned.push({ wallet, seen: 0, error: (err as Error).message });
        }
    }
    return { txs: found.sort((a, b) => (a.at < b.at ? 1 : -1)), wallets: scanned };
}
