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
    { host: "solo.mineshop.eu", port: 3333 },
    { host: "stratum-de.solo.mineshop.eu", port: 3333 },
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

const KEEP_DAYS = 30; // older checks are deleted on every batch
const MIN_GAP_MS = 50 * 60 * 1000; // one batch per hour, however many triggers call the cron
const TIMEOUT_MS = 3000;

/**
 * Round trip of a real stratum request: connect, send mining.subscribe, wait for the reply (ms), or null when the pool
 * does not answer in time. A bare TCP connect would be misleading: pools behind an edge proxy accept the connection at
 * once, wherever the real server is, while the reply has to come from the pool itself.
 */
function stratumRoundTripMs(host: string, port: number): Promise<number | null> {
    return new Promise((resolve) => {
        let done = false;
        let sent = 0;
        let buf = "";
        const sock = net.connect({ host, port });
        const finish = (v: number | null) => {
            if (done) return;
            done = true;
            sock.destroy();
            resolve(v);
        };
        sock.once("connect", () => {
            sent = performance.now();
            sock.write('{"id":1,"method":"mining.subscribe","params":["evama-latency/1.0"]}\n');
        });
        sock.on("data", (d) => {
            buf += d.toString("utf8");
            if (/"id"\s*:\s*1\b/.test(buf) && sent) finish(Math.max(1, Math.round(performance.now() - sent)));
            else if (buf.length > 20000) finish(null);
        });
        sock.once("error", () => finish(null));
        sock.setTimeout(TIMEOUT_MS, () => finish(null));
    });
}

/** Up to 3 round trips (stops after 2 failures); the median of the successful ones, or null. */
async function pingOne(host: string, port: number): Promise<number | null> {
    const ok: number[] = [];
    let fails = 0;
    for (let i = 0; i < 3 && fails < 2; i++) {
        const ms = await stratumRoundTripMs(host, port);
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
        const last = await db.miningPoolPing.findFirst({ where: { via: "stratum" }, orderBy: { t: "desc" }, select: { t: true } });
        if (last && Date.now() - last.t.getTime() < MIN_GAP_MS) return { skipped: true, pools: 0, ok: 0 };
    }
    const t = new Date();
    const res = await Promise.all(PING_POOLS.map(async (p) => ({ ...p, ms: await pingOne(p.host, p.port) })));
    await db.miningPoolPing.createMany({ data: res.map((r) => ({ host: r.host, port: r.port, t, ms: r.ms, via: "stratum" })) });
    // The first version measured only the TCP connect, which proxied pools answer at once; those rows would skew the ranking.
    await db.miningPoolPing.deleteMany({ where: { OR: [{ t: { lt: new Date(Date.now() - KEEP_DAYS * 86400000) } }, { via: "tcp" }] } });
    return { skipped: false, pools: res.length, ok: res.filter((r) => r.ms !== null).length };
}
