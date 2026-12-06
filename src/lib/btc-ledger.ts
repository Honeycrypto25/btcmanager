import { db } from "./db";
import { deriveAddress, parseExtendedPublicKey, type ParsedXpub, type ScriptType } from "./btc-xpub";
import { getPriceHistory, getCurrentBtcPrice, syncWallet } from "./btc";

/**
 * Sync for Ledger accounts (xpub/ypub/zpub) and plain addresses together.
 *
 * 1. Every wallet is scanned: an XPUB wallet derives receive (m/0/i) and change (m/1/i) addresses until 20 unused
 *    ones in a row; a single address is just itself. Per address we read the balance and all transactions from
 *    mempool.space.
 * 2. Because all wallets are known, a movement between two of the user's own wallets is recognised as INTERNAL and
 *    never counted as a purchase (so average buy price / ROI stay correct).
 * 3. BitcoinTxEvent keeps the full activity (IN / OUT / INTERNAL_*) for the movements list and email alerts;
 *    BitcoinTransaction stays "external incoming only" (what the BTC pages already calculate from).
 */

const MEMPOOL = "https://mempool.space/api";
const GAP_LIMIT = 20;
const BATCH = 10;
const MAX_INDEX = 400;
const CONCURRENCY = 4;
const SATS = 100_000_000;

interface RawTx {
    txid: string;
    status?: { confirmed?: boolean; block_time?: number };
    vin: { prevout?: { scriptpubkey_address?: string; value: number } }[];
    vout: { scriptpubkey_address?: string; value: number }[];
}

interface AddrStats {
    chain_stats: { funded_txo_sum: number; spent_txo_sum: number; tx_count: number };
    mempool_stats: { funded_txo_sum: number; spent_txo_sum: number; tx_count: number };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mempoolGet<T>(path: string): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const res = await fetch(`${MEMPOOL}${path}`, { cache: "no-store" });
            if (res.ok) return (await res.json()) as T;
            if (res.status !== 429 && res.status < 500) throw new Error(`mempool.space ${res.status} for ${path}`);
            lastErr = new Error(`mempool.space ${res.status}`);
        } catch (e) {
            lastErr = e;
        }
        await sleep(500 * 3 ** attempt);
    }
    throw lastErr instanceof Error ? lastErr : new Error("mempool.space request failed");
}

async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length);
    let next = 0;
    await Promise.all(
        Array.from({ length: Math.min(n, items.length) }, async () => {
            while (next < items.length) {
                const i = next++;
                out[i] = await fn(items[i]);
            }
        }),
    );
    return out;
}

async function fetchAddressTxs(address: string): Promise<RawTx[]> {
    const all: RawTx[] = [];
    let path = `/address/${address}/txs`;
    for (let page = 0; page < 60; page++) {
        const txs = await mempoolGet<RawTx[]>(path);
        if (!Array.isArray(txs) || txs.length === 0) break;
        all.push(...txs);
        const confirmed = txs.filter((t) => t.status?.confirmed);
        if (confirmed.length < 25) break;
        path = `/address/${address}/txs/chain/${confirmed[confirmed.length - 1].txid}`;
    }
    return all;
}

interface Scan {
    addresses: Set<string>; // every address of this wallet that was derived / checked
    txs: Map<string, RawTx>;
    balanceSats: number;
    usedCount: number;
}

async function scanAddresses(addrs: string[]): Promise<{ used: string[]; txs: RawTx[]; balanceSats: number; stats: AddrStats[] }> {
    const stats = await pool(addrs, CONCURRENCY, (a) => mempoolGet<AddrStats>(`/address/${a}`));
    const used: string[] = [];
    let balanceSats = 0;
    stats.forEach((s, i) => {
        balanceSats += s.chain_stats.funded_txo_sum - s.chain_stats.spent_txo_sum + s.mempool_stats.funded_txo_sum - s.mempool_stats.spent_txo_sum;
        if (s.chain_stats.tx_count + s.mempool_stats.tx_count > 0) used.push(addrs[i]);
    });
    const txLists = await pool(used, CONCURRENCY, fetchAddressTxs);
    return { used, txs: txLists.flat(), balanceSats, stats };
}

async function scanXpub(parsed: ParsedXpub): Promise<Scan> {
    const addresses = new Set<string>();
    const txs = new Map<string, RawTx>();
    let balanceSats = 0;
    let usedCount = 0;
    for (const chain of [0, 1] as const) {
        let index = 0;
        let lastUsed = -1;
        while (index < MAX_INDEX && index - lastUsed <= GAP_LIMIT) {
            const addrs: string[] = [];
            for (let i = 0; i < BATCH; i++) addrs.push(deriveAddress(parsed, chain, index + i));
            const r = await scanAddresses(addrs);
            addrs.forEach((a, i) => {
                addresses.add(a);
                if (r.used.includes(a)) lastUsed = index + i;
            });
            r.txs.forEach((t) => txs.set(t.txid, t));
            balanceSats += r.balanceSats;
            usedCount += r.used.length;
            index += BATCH;
        }
    }
    return { addresses, txs, balanceSats, usedCount };
}

async function scanSingle(address: string): Promise<Scan> {
    const r = await scanAddresses([address]);
    const txs = new Map<string, RawTx>();
    r.txs.forEach((t) => txs.set(t.txid, t));
    return { addresses: new Set([address]), txs, balanceSats: r.balanceSats, usedCount: r.used.length };
}

type Direction = "IN" | "OUT" | "INTERNAL_IN" | "INTERNAL_OUT";

interface Movement {
    txid: string;
    direction: Direction;
    amountBtc: number;
    timestamp: Date;
    confirmed: boolean;
}

function classify(txs: Map<string, RawTx>, own: Set<string>, allOwn: Set<string>): Movement[] {
    const out: Movement[] = [];
    for (const tx of txs.values()) {
        let recv = 0;
        let sent = 0;
        let otherOwnIn = false;
        let otherOwnOut = false;
        for (const o of tx.vout) {
            const a = o.scriptpubkey_address;
            if (!a) continue;
            if (own.has(a)) recv += o.value;
            else if (allOwn.has(a)) otherOwnOut = true;
        }
        for (const i of tx.vin) {
            const a = i.prevout?.scriptpubkey_address;
            if (!a) continue;
            if (own.has(a)) sent += i.prevout!.value;
            else if (allOwn.has(a)) otherOwnIn = true;
        }
        const net = recv - sent;
        if (net === 0) continue;
        const confirmed = !!tx.status?.confirmed;
        const timestamp = new Date((tx.status?.block_time ?? Math.floor(Date.now() / 1000)) * 1000);
        if (net > 0) out.push({ txid: tx.txid, direction: otherOwnIn ? "INTERNAL_IN" : "IN", amountBtc: net / SATS, timestamp, confirmed });
        else out.push({ txid: tx.txid, direction: otherOwnOut ? "INTERNAL_OUT" : "OUT", amountBtc: -net / SATS, timestamp, confirmed });
    }
    return out;
}

export interface BtcSyncResult {
    walletId: string;
    walletName: string;
    ok: boolean;
    note: string;
    newMovements: number;
    balanceBtc: number | null;
}

export async function syncAllBitcoinWallets(): Promise<BtcSyncResult[]> {
    const wallets = await db.bitcoinWallet.findMany({ orderBy: { createdAt: "asc" } });
    const results: BtcSyncResult[] = [];
    const scans = new Map<string, Scan>();

    // Phase 1: scan every wallet (sequentially, to stay friendly with the public API).
    for (const w of wallets) {
        try {
            let scan: Scan;
            if (w.kind === "XPUB") {
                const parsed = parseExtendedPublicKey(w.address);
                // Ledger Live shows an "xpub" for every account type, so the address type (legacy / SegWit / native
                // SegWit) is unknown: try all three until one shows activity, then remember it.
                const autoDetect = w.address.startsWith("xpub") && (!w.scriptType || w.scriptType === "auto" || !w.usedAddresses);
                if (autoDetect) {
                    const found: { type: ScriptType; scan: Scan }[] = [];
                    for (const type of ["p2wpkh", "p2sh-p2wpkh", "p2pkh"] as ScriptType[]) {
                        const s = await scanXpub({ root: parsed.root, type });
                        if (s.usedCount > 0) found.push({ type, scan: s });
                    }
                    if (found.length === 0) {
                        scan = { addresses: new Set(), txs: new Map(), balanceSats: 0, usedCount: 0 };
                        await db.bitcoinWallet.update({ where: { id: w.id }, data: { scriptType: "auto" } });
                    } else {
                        scan = {
                            addresses: new Set(found.flatMap((f) => [...f.scan.addresses])),
                            txs: new Map(found.flatMap((f) => [...f.scan.txs])),
                            balanceSats: found.reduce((s, f) => s + f.scan.balanceSats, 0),
                            usedCount: found.reduce((s, f) => s + f.scan.usedCount, 0),
                        };
                        await db.bitcoinWallet.update({ where: { id: w.id }, data: { scriptType: found[0].type } });
                    }
                } else {
                    scan = await scanXpub({ root: parsed.root, type: (w.scriptType as ScriptType) || parsed.type });
                }
            } else {
                scan = await scanSingle(w.address);
            }
            scans.set(w.id, scan);
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            await db.bitcoinWallet.update({ where: { id: w.id }, data: { lastSyncNote: `Eroare: ${msg}`.slice(0, 500) } });
            results.push({ walletId: w.id, walletName: w.name, ok: false, note: msg, newMovements: 0, balanceBtc: null });
        }
    }

    const allOwn = new Set<string>();
    scans.forEach((s) => s.addresses.forEach((a) => allOwn.add(a)));
    if (scans.size === 0) return results;

    const [priceHistory, currentPrice] = await Promise.all([getPriceHistory("1d", 1000), getCurrentBtcPrice()]);
    const priceAt = (ts: number): number => {
        const c = priceHistory.find((p: { time: number; close: number }) => p.time >= ts);
        return c ? c.close : priceHistory.length ? priceHistory[priceHistory.length - 1].close : currentPrice;
    };

    // Phase 2: classify, store movements, keep purchases (external incoming) in BitcoinTransaction.
    for (const w of wallets) {
        const scan = scans.get(w.id);
        if (!scan) continue;
        try {
            const moves = classify(scan.txs, scan.addresses, allOwn);
            const existing = await db.bitcoinTxEvent.findMany({ where: { walletId: w.id } });
            const byTxid = new Map(existing.map((e) => [e.txid, e]));
            const baseline = existing.length === 0; // first sync: do not email the whole history
            const now = new Date();
            let created = 0;
            for (const m of moves) {
                const ex = byTxid.get(m.txid);
                if (!ex) {
                    await db.bitcoinTxEvent.create({
                        data: { walletId: w.id, txid: m.txid, direction: m.direction, amountBtc: m.amountBtc, priceAtTime: priceAt(m.timestamp.getTime()), confirmed: m.confirmed, timestamp: m.timestamp, notifiedAt: baseline ? now : null },
                    });
                    created++;
                } else if (ex.direction !== m.direction || ex.confirmed !== m.confirmed || Math.abs(ex.amountBtc - m.amountBtc) > 1e-9 || ex.timestamp.getTime() !== m.timestamp.getTime()) {
                    await db.bitcoinTxEvent.update({ where: { id: ex.id }, data: { direction: m.direction, amountBtc: m.amountBtc, confirmed: m.confirmed, timestamp: m.timestamp } });
                }
            }

            if (w.kind === "XPUB") {
                // Purchases = external incoming only; rebuilt from the classification so a later-added wallet can reclassify.
                const wanted = moves.filter((m) => m.direction === "IN");
                const wantedIds = new Set(wanted.map((m) => m.txid));
                await db.bitcoinTransaction.deleteMany({ where: { walletId: w.id, txid: { notIn: [...wantedIds] } } });
                const have = new Set((await db.bitcoinTransaction.findMany({ where: { walletId: w.id }, select: { txid: true } })).map((t) => t.txid));
                const toAdd = wanted.filter((m) => !have.has(m.txid));
                if (toAdd.length) {
                    await db.bitcoinTransaction.createMany({
                        data: toAdd.map((m) => ({ txid: m.txid, amount: m.amountBtc, priceAtTime: priceAt(m.timestamp.getTime()), timestamp: m.timestamp, walletId: w.id })),
                        skipDuplicates: true,
                    });
                }
            } else {
                await syncWallet(w.id, w.address).catch((e) => console.error("syncWallet failed", w.address, e));
                // A transfer that came from one of the user's other wallets is not a purchase.
                const internalIn = moves.filter((m) => m.direction === "INTERNAL_IN").map((m) => m.txid);
                if (internalIn.length) await db.bitcoinTransaction.deleteMany({ where: { walletId: w.id, txid: { in: internalIn } } });
            }

            const balanceBtc = scan.balanceSats / SATS;
            const note = scan.usedCount === 0 && w.kind === "XPUB"
                ? "Nicio activitate găsită pe acest cont (verifică cheia; conturile Taproot nu sunt suportate)"
                : `${scan.usedCount} adrese cu activitate · ${scan.txs.size} tranzacții${created ? ` · ${created} mișcări noi` : ""}`;
            await db.bitcoinWallet.update({ where: { id: w.id }, data: { balanceBtc, usedAddresses: scan.usedCount, lastSyncedAt: now, lastSyncNote: note } });
            results.push({ walletId: w.id, walletName: w.name, ok: true, note, newMovements: created, balanceBtc });
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            await db.bitcoinWallet.update({ where: { id: w.id }, data: { lastSyncNote: `Eroare: ${msg}`.slice(0, 500) } }).catch(() => undefined);
            results.push({ walletId: w.id, walletName: w.name, ok: false, note: msg, newMovements: 0, balanceBtc: null });
        }
    }
    return results;
}
