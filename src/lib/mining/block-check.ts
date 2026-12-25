import "server-only";
import { Resend } from "resend";
import { db } from "@/lib/db";
import { ckStatsUrl } from "@/lib/mining/pool-stats";
import { freezeSplit } from "@/lib/mining/split";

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
        if (pool === "at") {
            const j = (await getJson(`https://w9hv08n3kh.execute-api.us-east-1.amazonaws.com/prod/api/v2/dashboard/${encodeURIComponent(addr)}`)) as { workers?: { name?: string; bestShare?: { difficulty?: number } }[] };
            return (j.workers ?? []).map((w) => ({ name: String(w.name ?? "").split(".").slice(1).join(".") || String(w.name ?? ""), best: Number(w.bestShare?.difficulty) || 0 }));
        }
        if (pool === "pp") {
            const j = (await getJson(`https://public-pool.io:40557/api/client/${encodeURIComponent(addr)}`)) as { workers?: { name?: string; bestDifficulty?: number | string }[] };
            return (j.workers ?? []).map((w) => ({ name: String(w.name ?? ""), best: Number(w.bestDifficulty) || 0 }));
        }
        const j = (await getJson(ckStatsUrl(pool, addr))) as { worker?: { workername?: string; bestever?: number | string; bestshare?: number | string }[] };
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
    const poolHost: Record<string, string> = { ck: "solo.ckpool.org", de: "desolo.ckpool.org", fr: "frsolo.ckpool.org", eu: "eusolo.ckpool.org", st: "stratum.ckpool.org", pp: "public-pool.io", at: "solo.atlaspool.io", ms: "solo.mineshop.eu", md: "stratum-de.solo.mineshop.eu" };
    let ws: Awaited<ReturnType<typeof workers>> = [];
    try {
        ws = (await workers(rows[0]?.pool ?? "ck", b.address)).sort((x, y) => y.best - x.best);
    } catch {
        // the worker list is only a bonus in the email
    }
    const when = b.blockTime ? b.blockTime.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " (London time)" : "–";
    const rewardBtc = b.rewardSats !== null ? (b.rewardSats / 1e8).toFixed(4) : null;
    const subject = `${test ? "[TEST] " : ""}🎉 BLOCK FOUND! ${names.join(" / ")} just solved a Bitcoin block`;
    const GOLD = "#d9a441";
    const row = (label: string, value: string) =>
        `<tr><td style="padding:8px 0;color:#8a8478;font-size:13px;width:110px;vertical-align:top">${label}</td><td style="padding:8px 0;color:#1a1a1a;font-size:15px;font-weight:600">${value}</td></tr>`;
    const button = (href: string, label: string, primary: boolean) =>
        `<a href="${href}" style="display:inline-block;margin:4px 6px 4px 0;padding:12px 22px;border-radius:999px;font-size:15px;font-weight:700;text-decoration:none;${primary ? `background:${GOLD};color:#1a1200;border:2px solid ${GOLD}` : `background:#ffffff;color:#1a1a1a;border:2px solid ${GOLD}`}">${label}</a>`;
    const html = `<div style="background:#f4efe6;padding:24px 12px;font-family:Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;border-radius:16px;overflow:hidden;background:#ffffff;border:1px solid #e6dcc6">
${test ? `<tr><td style="background:#fff3cd;padding:10px 20px;color:#5c4400;font-size:13px;line-height:1.4"><b>This is a test email.</b> No block was found: the block, transaction and reward below are made up, so you can see what the real message looks like.</td></tr>` : ""}
<tr><td align="center" style="background:#111111;padding:34px 20px 28px;border-bottom:4px solid ${GOLD}">
<div style="font-size:30px;letter-spacing:8px;line-height:1">🎉 🥳 ₿ 🥳 🎉</div>
<div style="margin-top:14px;font-size:34px;font-weight:800;color:${GOLD};letter-spacing:1px;line-height:1.1">BLOCK FOUND!</div>
<div style="margin-top:10px;font-size:16px;color:#f3ecdc">${names.map(esc).join(" / ")} just solved a Bitcoin block</div>
</td></tr>
<tr><td align="center" style="padding:28px 20px 8px">
<div style="font-size:12px;letter-spacing:2px;color:#8a8478;text-transform:uppercase">Block reward</div>
<div style="margin-top:6px;font-size:44px;font-weight:800;color:#1a1a1a;line-height:1.1">${rewardBtc !== null ? `${rewardBtc} <span style="color:${GOLD}">BTC</span>` : "–"}</div>
<div style="margin-top:8px;font-size:15px;color:#4a463e">Congratulations! The lottery ticket paid off. 🍀</div>
</td></tr>
<tr><td style="padding:12px 28px 4px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eee5d2;border-bottom:1px solid #eee5d2">
${row("Miner", names.map(esc).join(" / ") + (rows.length ? ` <span style="color:#8a8478;font-weight:400">(${rows.map((r) => esc(poolHost[r.pool] ?? r.pool)).join(", ")})</span>` : ""))}
${row("Block", b.height ? "#" + b.height : "–")}
${row("Found at", esc(when))}
${row("Address", `<span style="font-family:Menlo,Consolas,monospace;font-size:12px;font-weight:400;word-break:break-all">${esc(b.address)}</span>`)}
</table>
</td></tr>
${ws.length ? `<tr><td style="padding:14px 28px 0"><div style="font-size:13px;color:#8a8478;margin-bottom:6px">Workers on this address (best share)</div>${ws.map((w, i) => `<div style="font-size:15px;color:#1a1a1a;padding:2px 0">${esc(w.name || "worker")} · <b>${fmtDiff(w.best)}</b>${i === 0 ? ` <span style="color:#a06a00">← most likely the one that found it</span>` : ""}</div>`).join("")}</td></tr>` : ""}
<tr><td style="padding:22px 28px 8px">
${button(`https://mempool.space/tx/${esc(b.txid)}`, "View the transaction", true)}${b.height ? button(`https://mempool.space/block/${b.height}`, "View the block", false) : ""}
</td></tr>
<tr><td style="padding:12px 28px 28px;color:#6b665c;font-size:13px;line-height:1.5">The reward is paid straight to your address, but it can only be spent after 100 confirmations (about 17 hours). This email is sent only when a block is found.</td></tr>
</table>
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
                const created = await db.miningBlockFound.create({ data: { userId, address, txid: tx.txid, height: tx.height, rewardSats: tx.rewardSats, blockTime: new Date(tx.time * 1000) } });
                found++;
                try {
                    await freezeSplit(userId, address, created.id, created.rewardSats); // the split of this reward between the owners, saved now
                } catch (err) {
                    console.warn("[mining] could not save the reward split:", (err as Error).message);
                }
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
