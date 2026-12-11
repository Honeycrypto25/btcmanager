import "server-only";
import { Connection } from "@solana/web3.js";
import { getRpcUrl } from "./wallet";

/**
 * On-chain cross-check for the loan transactions page. The page's history comes from Fluid's indexer, which can
 * lag (or miss a transaction); this asks the Solana RPC directly, so each row can show whether the chain confirms it.
 * (Operations Fluid does not list are added to the history by lend-chain-history.ts.)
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
