import "server-only";
import { Resend } from "resend";
import { db } from "@/lib/db";

/**
 * Looks for a block found by one of the user's solo miners and emails the owner, only then. A solo-mined block pays its
 * reward straight to the miner's address in the coinbase transaction, so the check is: does the address have a coinbase
 * transaction? (mempool.space). Runs from the hourly Solana cron, once per hour per address (MiningMiner.blockCheckedAt).
 * MINING_BLOCK_EMAIL=0 turns the email off. Never throws into the cron.
 */

const GAP_MS = 50 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const MAX_ADDRESSES = 20;

type Cb = { txid: string; height: number | null; time: number | null; rewardSats: number };
type Worker = { name: string; best: number };

async function getJson(url: string, ms = 10000): Promise<unknown> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
        const r = await fetch(url, { signal: ctl.signal, cache: "no-store", headers: { accept: "application/json" } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
    } finally {
        clearTimeout(t);
    }
}

/** Confirmed coinbase transactions among the address's latest transactions. */
async function coinbaseTxs(addr: string): Promise<Cb[]> {
    const txs = (await getJson(`https://mempool.space/api/address/${encodeURIComponent(addr)}/txs`)) as {
        txid: string;
        vin?: { is_coinbase?: boolean }[];
        vout?: { scriptpubkey_address?: string; value?: number }[];
        status?: { confirmed?: boolean; block_height?: number; block_time?: number };
    }[];
    if (!Array.isArray(txs)) throw new Error("unexpected response");
    return txs
        .filter((x) => x.vin?.some((v) => v.is_coinbase) && x.status?.confirmed)
        .map((x) => ({
            txid: x.txid,
            height: x.status?.block_height ?? null,
            time: x.status?.block_time ?? null,
            rewardSats: (x.vout ?? []).filter((o) => o.scriptpubkey_address === addr).reduce((s, o) => s + (o.value ?? 0), 0),
        }));
}

/** Workers on the address with their best share, from the pool (best effort; the email works without it). */
async function workers(pool: string, addr: string): Promise<Worker[]> {
    try {
        if (pool === "pp") {
            const j = (await getJson(`https://public-pool.io:40557/api/client/${encodeURIComponent(addr)}`)) as { workers?: { name?: string; bestDifficulty?: number | string }[] };
            return (j.workers ?? []).map((w) => ({ name: String(w.name ?? ""), best: Number(w.bestDifficulty) || 0 }));
        }
        const j = (await getJson(`https://solo.ckpool.org/users/${encodeURIComponent(addr)}`)) as { worker?: { workername?: string; bestever?: number | string; bestshare?: number | string }[] };
        return (j.worker ?? []).map((w) => ({ name: String(w.workername ?? "").split(".").slice(1).join(".") || String(w.workername ?? ""), best: Number(w.bestever ?? w.bestshare) || 0 }));
    } catch {
        return [];
    }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const fmtDiff = (d: number) => {
    const u = ["", "K", "M", "G", "T", "P"];
    let i = 0;
    while (d >= 1000 && i < u.length - 1) {
        d /= 1000;
        i++;
    }
    return d.toFixed(d < 10 ? 2 : 1) + u[i];
};

async function sendBlockEmail(b: { id: string; userId: string; address: string; txid: string; height: number | null; rewardSats: number | null; blockTime: Date | null }, test = false): Promise<boolean> {
    if (!test && process.env.MINING_BLOCK_EMAIL === "0") return true; // off: count it as handled so it is not retried
    const apiKey = process.env.RESEND_API_KEY;
    const to = process.env.REPORT_EMAIL_TO;
    if (!apiKey || !to) return false;
    const rows = await db.miningMiner.findMany({ where: { userId: b.userId, address: b.address }, orderBy: { sortOrder: "asc" } });
    const names = [...new Set(rows.map((r) => r.name.trim() || "Miner fără nume"))];
    const poolHost: Record<string, string> = { ck: "solo.ckpool.org", de: "desolo.ckpool.org", fr: "frsolo.ckpool.org", eu: "eusolo.ckpool.org", st: "stratum.ckpool.org", pp: "public-pool.io" };
    let ws: Awaited<ReturnType<typeof workers>> = [];
    try {
        ws = (await workers(rows[0]?.pool ?? "ck", b.address)).sort((x, y) => y.best - x.best);
    } catch {
        // the worker list is only a bonus in the email
    }
    const when = b.blockTime ? b.blockTime.toLocaleString("ro-RO", { timeZone: "Europe/London", day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–";
    const reward = b.rewardSats !== null ? (b.rewardSats / 1e8).toFixed(4) + " BTC" : "–";
    const subject = `${test ? "[TEST] " : ""}🎉 Bloc găsit de ${names.join(" / ")}!`;
    const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#111;max-width:560px">
${test ? `<p style="background:#fff3cd;border:1px solid #e0c36a;padding:8px 12px;border-radius:6px;margin:0 0 12px"><b>Email de test.</b> Nu s-a găsit niciun bloc; blocul, tranzacția și recompensa de mai jos sunt inventate, doar ca să vezi cum arată mesajul real.</p>` : ""}<h2 style="margin:0 0 12px">🎉 Ai găsit un bloc Bitcoin!</h2>
<p><b>Miner:</b> ${names.map(esc).join(" / ")}${rows.length ? ` (${rows.map((r) => esc(poolHost[r.pool] ?? r.pool)).join(", ")})` : ""}</p>
<p><b>Adresă:</b> <code>${esc(b.address)}</code></p>
<p><b>Bloc:</b> #${b.height ?? "–"} · <b>Recompensă:</b> ${reward} · <b>Găsit la:</b> ${esc(when)} (ora Londrei)</p>
${ws.length ? `<p><b>Workeri pe această adresă</b> (cel mai bun share):<br>${ws.map((w, i) => `${esc(w.name || "worker")} · ${fmtDiff(w.best)}${i === 0 ? " ← probabil cel care a găsit blocul" : ""}`).join("<br>")}</p>` : ""}
<p><a href="https://mempool.space/tx/${esc(b.txid)}">Tranzacția coinbase</a> · ${b.height ? `<a href="https://mempool.space/block/${b.height}">Blocul</a>` : ""}</p>
<p style="color:#666;font-size:13px">Recompensa vine direct la adresa ta, dar poate fi cheltuită abia după 100 de confirmări (aproximativ 17 ore). Acest email se trimite doar când se găsește un bloc.</p>
</div>`;
    const from = process.env.REPORT_EMAIL_FROM ?? "Portfolio <reports@evama.net>";
    const res = await new Resend(apiKey).emails.send({ from, to, subject, html });
    if (res.error) {
        console.warn("[block-alert] send failed:", res.error.message);
        return false;
    }
    return true;
}

export async function checkBlocksFound(): Promise<{ checked: number; found: number }> {
    const due = await db.miningMiner.findMany({ where: { OR: [{ blockCheckedAt: null }, { blockCheckedAt: { lt: new Date(Date.now() - GAP_MS) } }] }, orderBy: { createdAt: "asc" } });
    const groups = new Map<string, { userId: string; address: string }>();
    for (const m of due) groups.set(`${m.userId}|${m.address}`, { userId: m.userId, address: m.address });

    let checked = 0;
    let found = 0;
    for (const { userId, address } of [...groups.values()].slice(0, MAX_ADDRESSES)) {
        let txs: Cb[];
        try {
            txs = await coinbaseTxs(address);
        } catch (e) {
            console.warn("[block-check] mempool.space failed:", (e as Error).message);
            // look again in ~10 minutes instead of on every cron call
            await db.miningMiner.updateMany({ where: { userId, address }, data: { blockCheckedAt: new Date(Date.now() - GAP_MS + RETRY_MS) } });
            continue;
        }
        const all = await db.miningMiner.findMany({ where: { userId, address }, select: { createdAt: true } });
        const since = Math.min(...all.map((r) => r.createdAt.getTime())) - 30 * 60 * 1000; // blocks from before the miner was added are not news
        for (const tx of txs) {
            if (!tx.time || tx.time * 1000 < since) continue;
            try {
                await db.miningBlockFound.create({ data: { userId, address, txid: tx.txid, height: tx.height, rewardSats: tx.rewardSats, blockTime: new Date(tx.time * 1000) } });
                found++;
            } catch {
                // already recorded (unique userId + txid)
            }
        }
        await db.miningMiner.updateMany({ where: { userId, address }, data: { blockCheckedAt: new Date() } });
        checked++;
    }

    // Send the email for every block not yet emailed (a failed send is retried on the next run, for a week).
    const pending = await db.miningBlockFound.findMany({ where: { emailed: false, createdAt: { gt: new Date(Date.now() - 7 * 86400000) } } });
    for (const b of pending) {
        const claim = await db.miningBlockFound.updateMany({ where: { id: b.id, emailed: false }, data: { emailed: true } }); // one run sends, even if two overlap
        if (claim.count !== 1) continue;
        let ok = false;
        try {
            ok = await sendBlockEmail(b);
        } catch (e) {
            console.warn("[block-alert] failed:", (e as Error).message);
        }
        if (!ok) await db.miningBlockFound.update({ where: { id: b.id }, data: { emailed: false } });
    }
    return { checked, found };
}

/** Sends the block-found email with made-up block data, so the owner can see what the real one looks like. Nothing is stored. */
export async function sendTestBlockEmail(userId: string): Promise<{ ok: boolean; reason?: string }> {
    if (!process.env.RESEND_API_KEY || !process.env.REPORT_EMAIL_TO) return { ok: false, reason: "RESEND_API_KEY or REPORT_EMAIL_TO is not set" };
    const miner = await db.miningMiner.findFirst({ where: { userId }, orderBy: { sortOrder: "asc" } });
    if (!miner) return { ok: false, reason: "no miner added yet" };
    const ok = await sendBlockEmail(
        { id: "test", userId, address: miner.address, txid: "0".repeat(64), height: 900000, rewardSats: 312820000, blockTime: new Date() },
        true,
    );
    return ok ? { ok: true } : { ok: false, reason: "Resend refused the email (see the Vercel logs)" };
}
