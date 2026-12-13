import net from "node:net";
import { db } from "@/lib/db";

/** Stratum endpoints measured by the hourly cron. Same list as the pool table on /btc/mining. */
export const PING_POOLS: { host: string; port: number }[] = [
    { host: "desolo.ckpool.org", port: 3333 },
    { host: "frsolo.ckpool.org", port: 3333 },
    { host: "public-pool.io", port: 3333 },
    { host: "stratum.ckpool.org", port: 3333 },
    { host: "solo.ckpool.org", port: 3333 },
    { host: "eusolo.ckpool.org", port: 3333 },
    { host: "uesolo.ckpool.org", port: 3333 },
    { host: "uwsolo.ckpool.org", port: 3333 },
    { host: "sgsolo.ckpool.org", port: 3333 },
    { host: "ausolo.ckpool.org", port: 3333 },
    { host: "solo.atlaspool.io", port: 3333 },
    { host: "solo.stratum.braiins.com", port: 3333 },
    { host: "btc.solopool.org", port: 8005 },
    { host: "public-pool.io", port: 21496 },
    { host: "stratum.kano.is", port: 3333 },
    { host: "btc.viabtc.io", port: 3333 },
    { host: "eu.zsolo.bid", port: 6057 },
    { host: "btc-eu.luckymonster.pro", port: 7112 },
    { host: "eu1.solopool.org", port: 8005 },
    { host: "mining.dmnd.work", port: 1000 },
];

const KEEP_DAYS = 40;
const MIN_GAP_MS = 50 * 60 * 1000; // one batch per hour, however many triggers call the cron
const TIMEOUT_MS = 2500;

/** TCP handshake time to host:port in ms (DNS lookup excluded), or null when nothing answers in time. */
function tcpConnectMs(host: string, port: number): Promise<number | null> {
    return new Promise((resolve) => {
        let t1 = performance.now();
        let done = false;
        const sock = net.connect({ host, port });
        const finish = (v: number | null) => {
            if (done) return;
            done = true;
            sock.destroy();
            resolve(v);
        };
        sock.once("lookup", () => {
            t1 = performance.now();
        });
        sock.once("connect", () => finish(Math.max(1, Math.round(performance.now() - t1))));
        sock.once("error", () => finish(null));
        sock.setTimeout(TIMEOUT_MS, () => finish(null));
    });
}

/** Up to 3 connects (stops after 2 failures); the median of the successful ones, or null. */
async function pingOne(host: string, port: number): Promise<number | null> {
    const ok: number[] = [];
    let fails = 0;
    for (let i = 0; i < 3 && fails < 2; i++) {
        const ms = await tcpConnectMs(host, port);
        if (ms === null) fails++;
        else ok.push(ms);
    }
    if (!ok.length) return null;
    ok.sort((a, b) => a - b);
    return ok[Math.floor((ok.length - 1) / 2)];
}

/**
 * Measures every pool and stores one row each. Skipped when a batch was taken in the last 50 minutes (the cron has
 * several triggers), unless force is set. Safe to call from the cron: it only reads and writes the database the
 * cron already uses.
 */
export async function recordPoolPings(opts: { force?: boolean } = {}): Promise<{ skipped: boolean; pools: number; ok: number }> {
    if (!opts.force) {
        const last = await db.miningPoolPing.findFirst({ orderBy: { t: "desc" }, select: { t: true } });
        if (last && Date.now() - last.t.getTime() < MIN_GAP_MS) return { skipped: true, pools: 0, ok: 0 };
    }
    const t = new Date();
    const res = await Promise.all(PING_POOLS.map(async (p) => ({ ...p, ms: await pingOne(p.host, p.port) })));
    await db.miningPoolPing.createMany({ data: res.map((r) => ({ host: r.host, port: r.port, t, ms: r.ms })) });
    await db.miningPoolPing.deleteMany({ where: { t: { lt: new Date(Date.now() - KEEP_DAYS * 86400000) } } });
    return { skipped: false, pools: res.length, ok: res.filter((r) => r.ms !== null).length };
}
