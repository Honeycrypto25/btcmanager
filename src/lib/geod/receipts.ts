import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";
import { db } from "@/lib/db";
import { getRpcUrl } from "@/lib/solana/wallet";
import { GEOD_MINT } from "./constants";
import { geodWalletAddress } from "./wallet";
import { classifyReceipt, GEOD_RECEIPTS_SINCE, type GeodReceiptRow } from "./receipts-math";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const PAGE = 100;
// Solana has a newer transaction format (version 1): without asking for it, the RPC node refuses to return such transactions.
// The library's types only know version 0 so far.
const PARSED_OPTS = { maxSupportedTransactionVersion: 1 as 0, commitment: "confirmed" as const };

/**
 * Reads the new transactions of the bot wallet's GEOD account from the chain and stores what each one brought in.
 * Already stored signatures are skipped. Stops after a few seconds so the page never hangs; the rest is read next time.
 */
export async function syncGeodReceipts(userId: string): Promise<void> {
    const wallet = await geodWalletAddress();
    const connection = new Connection(getRpcUrl(), { commitment: "confirmed" });
    const { value: accounts } = await connection.getParsedTokenAccountsByOwner(new PublicKey(wallet), { mint: new PublicKey(GEOD_MINT) });
    const sinceSec = Date.parse(`${GEOD_RECEIPTS_SINCE}T00:00:00Z`) / 1000;
    const known = new Set((await db.geodReceipt.findMany({ where: { userId }, select: { signature: true } })).map((r) => r.signature));
    const deadline = Date.now() + 8_000;

    for (const account of accounts) {
        const todo: { signature: string; blockTime: number }[] = [];
        let before: string | undefined;
        for (let page = 0; page < 10; page++) {
            const sigs = await connection.getSignaturesForAddress(new PublicKey(account.pubkey), { limit: PAGE, before: before as never });
            for (const s of sigs) {
                const blockTime = Number(s.blockTime ?? 0);
                if (!s.err && blockTime >= sinceSec && !known.has(String(s.signature))) todo.push({ signature: String(s.signature), blockTime });
            }
            const oldest = sigs[sigs.length - 1];
            if (sigs.length < PAGE || Number(oldest?.blockTime ?? 0) < sinceSec) break;
            before = String(oldest.signature);
        }

        // oldest first, so an interrupted read continues where it stopped
        for (const s of todo.reverse()) {
            if (Date.now() > deadline) return;
            const tx = await connection.getParsedTransaction(s.signature as never, PARSED_OPTS).catch((e) => {
                console.warn("[geod-receipts] could not read", s.signature, (e as Error).message);
                return null; // one unreadable transaction must not hide the others
            });
            if (!tx?.meta) continue; // not readable yet: try again next time
            const meta = tx.meta;
            const geod = (list: typeof meta.preTokenBalances) => {
                const byOwner = new Map<string, number>();
                for (const b of list ?? []) {
                    if (String(b.mint) !== GEOD_MINT || !b.owner) continue;
                    byOwner.set(String(b.owner), (byOwner.get(String(b.owner)) ?? 0) + Number(b.uiTokenAmount.uiAmountString ?? 0));
                }
                return byOwner;
            };
            const pre = geod(meta.preTokenBalances);
            const post = geod(meta.postTokenBalances);
            const delta = (post.get(wallet) ?? 0) - (pre.get(wallet) ?? 0);
            const sender = [...pre.keys()].find((o) => o !== wallet && (post.get(o) ?? 0) < pre.get(o)!) ?? null;
            const programs = new Set<string>();
            for (const line of meta.logMessages ?? []) {
                const m = /^Program (\w+) invoke \[\d+\]$/.exec(line);
                if (m) programs.add(m[1]);
            }
            const signed = tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === wallet);
            const data = { userId, at: new Date(s.blockTime * 1000), amount: delta, sender, kind: classifyReceipt(delta, programs, signed) };
            await db.geodReceipt.upsert({ where: { signature: s.signature }, create: { signature: s.signature, ...data }, update: data });
            await sleep(150); // stay under the RPC node's request limit
        }
    }
}

export async function getGeodReceipts(userId: string): Promise<GeodReceiptRow[]> {
    const rows = await db.geodReceipt.findMany({ where: { userId, kind: "reward" }, orderBy: { at: "desc" } });
    return rows.map((r) => ({ signature: r.signature, at: r.at.toISOString(), amount: r.amount, sender: r.sender }));
}
