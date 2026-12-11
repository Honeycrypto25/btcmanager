// Cloudflare Worker: extra trigger for the Solana ladder (besides GitHub Actions and cron-job.org).
// Cron Trigger "* * * * *" (every minute), but it only touches the app (and so the database) when needed:
//   - once an hour: a normal sync (also tells the worker the price of the closest resting buy order);
//   - every minute while the SOL price is within FAST_PCT % (default 4) above that order, or at/below it;
//   - every 5 minutes while SOL is DROP_PCT % (default 10) or more below its 72-hour high.
// The price and the 72 h high come straight from Binance, so a calm minute costs no database time at all.
//
// Settings (Workers -> this worker -> Settings -> Variables and Secrets):
//   APP_URL      e.g. https://www.evama.net          (text, no trailing slash)
//   CRON_SECRET  same value as CRON_SECRET in Vercel (secret)
//   FAST_PCT     optional, default 4
//   DROP_PCT     optional, default 10

const HOUR = 3600_000;
let state = { nearest: null, at: 0 }; // closest resting buy limit price, and when the app last told us
let hist = { high: null, at: 0 }; // 72 h high of SOL

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(run(env, new Date(event.scheduledTime)));
  },
  // Opening the worker URL in a browser runs it once, to test (it still needs the secrets to be set).
  async fetch(_request, env) {
    return new Response(await run(env, new Date()), { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

async function getJson(url) {
  // Coinbase's exchange API refuses requests without a User-Agent.
  const res = await fetch(url, { headers: { "user-agent": "ladder-trigger" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function solPrice() {
  try {
    return Number((await getJson("https://data-api.binance.vision/api/v3/ticker/price?symbol=SOLUSDT")).price);
  } catch {
    return Number((await getJson("https://api.coinbase.com/v2/prices/SOL-USD/spot")).data.amount);
  }
}

async function high72h() {
  if (hist.high !== null && Date.now() - hist.at < 10 * 60_000) return hist.high;
  let high = NaN;
  try {
    const k = await getJson("https://data-api.binance.vision/api/v3/klines?symbol=SOLUSDT&interval=1h&limit=72");
    high = Math.max(...k.map((c) => Number(c[2])));
  } catch (err) {
    console.warn("binance klines failed:", String(err));
  }
  if (!(high > 0)) {
    try {
      // Coinbase hourly candles, newest first: [time, low, high, open, close, volume]
      const k = await getJson("https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=3600");
      high = Math.max(...k.slice(0, 72).map((c) => Number(c[2])));
    } catch (err) {
      console.warn("coinbase candles failed:", String(err));
    }
  }
  if (Number.isFinite(high) && high > 0) hist = { high, at: Date.now() };
  return hist.high;
}

async function callApp(env, params) {
  const res = await fetch(`${env.APP_URL}/api/cron/solana-ladder-sync?trigger=cloudflare&${params}`, {
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
    signal: AbortSignal.timeout(280000),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error("ladder trigger:", res.status, text.slice(0, 300));
    return { line: `${res.status} ${text.slice(0, 200)}` };
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (json && "nearestLimit" in json) state = { nearest: json.nearestLimit, at: Date.now() };
  // Something filled or was deposited: the closest order changed, so ask again next time.
  if (json?.results?.some((r) => r.filled > 0 || r.deposit !== null)) state.at = 0;
  return { line: `${res.status} ${text.slice(0, 200)}` };
}

async function run(env, when) {
  if (!env.APP_URL || !env.CRON_SECRET) return "APP_URL or CRON_SECRET is missing";
  const fastPct = Number(env.FAST_PCT) > 0 ? Number(env.FAST_PCT) : 4;
  const dropPct = Number(env.DROP_PCT) > 0 ? Number(env.DROP_PCT) : 10;
  try {
    // Hourly baseline (also the first run after the worker restarts): a normal, logged sync.
    if (Date.now() - state.at >= HOUR) {
      const r = await callApp(env, "");
      return `base: ${r.line}`;
    }
    const price = await solPrice();
    const high = await high72h();
    const near = state.nearest > 0 && price <= state.nearest * (1 + fastPct / 100);
    const drop = high > 0 && price <= high * (1 - dropPct / 100);
    const facts = `SOL ${price.toFixed(2)} · ordin ${state.nearest ?? "-"} · max72h ${high ? high.toFixed(2) : "-"}`;
    if (near) return `near: ${(await callApp(env, "quiet=1")).line} (${facts})`;
    if (drop && when.getUTCMinutes() % 5 === 0) return `drop: ${(await callApp(env, "quiet=1")).line} (${facts})`;
    return `idle (${facts})`;
  } catch (err) {
    console.error("ladder trigger failed:", String(err));
    return `error: ${String(err)}`;
  }
}
