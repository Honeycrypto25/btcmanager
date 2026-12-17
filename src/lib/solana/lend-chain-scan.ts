/**
 * Pure helpers for the on-chain completion of the Lend history (kept free of server-only imports so they can be unit-tested).
 *
 * Why this exists: the scan used to read only the wallet's latest 100 signatures and then keep only the 25 newest
 * candidates. As a wallet made more transactions after the last one Fluid lists, the older Lend operations fell out of
 * that window and disappeared from the history again. Now every page back to the cut-off date is read, and old
 * candidates are no longer starved by newer ones.
 */

export interface SigInfo {
    signature: string;
    blockTime?: number | bigint | null; // web3.js v3 returns a bigint
    err?: unknown;
}

export const SIG_PAGE = 100;
export const MAX_SIG_PAGES = 10; // up to 1000 signatures per wallet

/**
 * Reads signature pages (newest first) until one reaches back past `sinceMs`, a short page shows the history is
 * exhausted, or `maxPages` is hit (then `complete` is false: older transactions may be missing).
 */
export async function collectSignatures(
    fetchPage: (before?: string) => Promise<SigInfo[]>,
    sinceMs: number,
    opts: { pageSize?: number; maxPages?: number } = {}
): Promise<{ sigs: SigInfo[]; complete: boolean }> {
    const pageSize = opts.pageSize ?? SIG_PAGE;
    const maxPages = opts.maxPages ?? MAX_SIG_PAGES;
    const sigs: SigInfo[] = [];
    let before: string | undefined;
    for (let i = 0; i < maxPages; i++) {
        const page = await fetchPage(before);
        sigs.push(...page);
        if (page.length < pageSize) return { sigs, complete: true };
        const oldest = page[page.length - 1];
        if (oldest.blockTime != null && Number(oldest.blockTime) * 1000 < sinceMs) return { sigs, complete: true };
        before = oldest.signature;
    }
    return { sigs, complete: false };
}

/**
 * Candidates (newest first) in the order they are read: the `head` newest first, so a fresh payback shows up at once,
 * then the rest from the oldest forward. Results are cached per signature, so every visit makes progress through the
 * older ones instead of re-reading the same newest few.
 */
export function orderCandidates<T>(newestFirst: T[], head = 25): T[] {
    return [...newestFirst.slice(0, head), ...newestFirst.slice(head).reverse()];
}
