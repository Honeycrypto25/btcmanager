// Cloudflare Worker: extra trigger for the Solana ladder (besides GitHub Actions and cron-job.org).
// Cron Trigger "* * * * *" (every minute), but it only touches the app (and so the database) when needed:
//   - once an hour: a normal sync (also tells the worker the price of the closest resting buy order);
//   - every minute while the SOL price is within FAST_PCT % (default 4) above that order, or at/below it;
//   - every 5 minutes while SOL is DROP_PCT % (default 10) or more below its 72-hour high.
// Price comes from Jupiter (public API), then Jupiter with JUPITER_API_KEY (optional secret), then Coinbase, then Binance (403
// from Cloudflare); the 72 h high from Coinbase candles, then Binance.
// A calm minute therefore costs no database time.
// State (closest order price, 72 h high) is kept in a KV namespace bound as STATE, because most runs are a new isolate.
//
// Settings: variables APP_URL (e.g. https://www.evama.net), CRON_SECRET (secret), optional FAST_PCT, DROP_PCT, JUPITER_API_KEY (secret);
// KV binding STATE -> namespace "ladder-trigger-state".

const HOUR = 3600_000;
let state = { nearest: null, at: 0 };
let hist = { high: null, at: 0 };

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(run(env, new Date(event.scheduledTime)));
  },
  async fetch(_request, env) {
    return new Response(await run(env, new Date()), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
};

async function getJson(url, extraHeaders) {
  const res = await fetch(url, { headers: Object.assign({ 'user-agent': 'ladder-trigger' }, extraHeaders || {}), signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(res.status + ' ' + url);
  return res.json();
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';

// Price sources in order: Jupiter public API (the orders live there), Jupiter with the API key (if JUPITER_API_KEY is set),
// then Coinbase, then Binance (403 from Cloudflare most of the time).
async function solPrice(env) {
  const sources = [
    { name: 'jupiter', get: async () => Number((await getJson('https://lite-api.jup.ag/price/v3?ids=' + SOL_MINT))[SOL_MINT].usdPrice) },
    { name: 'jupiter-key', get: async () => Number((await getJson('https://api.jup.ag/price/v3?ids=' + SOL_MINT, { 'x-api-key': env.JUPITER_API_KEY || '' }))[SOL_MINT].usdPrice), needsKey: true },
    { name: 'coinbase', get: async () => Number((await getJson('https://api.coinbase.com/v2/prices/SOL-USD/spot')).data.amount) },
    { name: 'binance', get: async () => Number((await getJson('https://data-api.binance.vision/api/v3/ticker/price?symbol=SOLUSDT')).price) },
  ];
  for (const { name, get, needsKey } of sources) {
    if (needsKey && !env.JUPITER_API_KEY) continue;
    try {
      const price = await get();
      if (price > 0) return { price, src: name };
    } catch (err) {
      console.warn(name + ' price failed:', String(err));
    }
  }
  throw new Error('no price source answered');
}

async function high72h() {
  if (hist.high !== null && Date.now() - hist.at < 10 * 60_000) return hist.high;
  let high = NaN;
  try {
    const k = await getJson('https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=3600');
    high = Math.max(...k.slice(0, 72).map((c) => Number(c[2])));
  } catch (err) {
    console.warn('coinbase candles failed:', String(err));
  }
  if (!(high > 0)) {
    try {
      const k = await getJson('https://data-api.binance.vision/api/v3/klines?symbol=SOLUSDT&interval=1h&limit=72');
      high = Math.max(...k.map((c) => Number(c[2])));
    } catch (err) {
      console.warn('binance klines failed:', String(err));
    }
  }
  if (Number.isFinite(high) && high > 0) hist = { high, at: Date.now() };
  return hist.high;
}

async function callApp(env, params) {
  const res = await fetch(env.APP_URL + '/api/cron/solana-ladder-sync?trigger=cloudflare&' + params, {
    headers: { Authorization: 'Bearer ' + env.CRON_SECRET },
    signal: AbortSignal.timeout(280000),
  });
  const text = await res.text();
  if (!res.ok) {
    console.error('ladder trigger:', res.status, text.slice(0, 300));
    return { line: res.status + ' ' + text.slice(0, 200) };
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (json && 'nearestLimit' in json) state = { nearest: json.nearestLimit, at: Date.now() };
  // Something filled/deposited, or the sync reported an error: look again in 10 minutes (not on the next run).
  if (json?.results?.some((r) => r.filled > 0 || r.deposit !== null)) state.at = Date.now() - HOUR + 10 * 60_000;
  return { line: res.status + ' ' + text.slice(0, 200) };
}

// The worker is a fresh isolate on many runs, so the state lives in KV (binding STATE).
async function loadState(env) {
  if (!env.STATE) return;
  try {
    const v = await env.STATE.get('s', 'json');
    if (v?.state) state = v.state;
    if (v?.hist) hist = v.hist;
  } catch (err) {
    console.warn('kv read failed:', String(err));
  }
}

async function saveState(env, before) {
  if (!env.STATE) return;
  const now = JSON.stringify({ state, hist });
  if (now === before) return;
  try {
    await env.STATE.put('s', now);
  } catch (err) {
    console.warn('kv write failed:', String(err));
  }
}

async function run(env, when) {
  if (!env.APP_URL || !env.CRON_SECRET) return 'APP_URL or CRON_SECRET is missing';
  const fastPct = Number(env.FAST_PCT) > 0 ? Number(env.FAST_PCT) : 4;
  const dropPct = Number(env.DROP_PCT) > 0 ? Number(env.DROP_PCT) : 10;
  await loadState(env);
  const before = JSON.stringify({ state, hist });
  try {
    if (Date.now() - state.at >= HOUR) {
      const r = await callApp(env, '');
      // The call failed (HTTP error): retry in 5 minutes instead of on every run.
      if (Date.now() - state.at >= HOUR) state.at = Date.now() - HOUR + 5 * 60_000;
      await saveState(env, before);
      return 'base: ' + r.line;
    }
    const { price, src } = await solPrice(env);
    const high = await high72h();
    const near = state.nearest > 0 && price <= state.nearest * (1 + fastPct / 100);
    const drop = high > 0 && price <= high * (1 - dropPct / 100);
    const facts = 'SOL ' + price.toFixed(2) + ' (' + src + ') - ordin ' + (state.nearest ?? '-') + ' - max72h ' + (high ? high.toFixed(2) : '-');
    let out = 'idle (' + facts + ')';
    if (near) out = 'near: ' + (await callApp(env, 'quiet=1')).line + ' (' + facts + ')';
    else if (drop && when.getUTCMinutes() % 5 === 0) out = 'drop: ' + (await callApp(env, 'quiet=1')).line + ' (' + facts + ')';
    await saveState(env, before);
    return out;
  } catch (err) {
    console.error('ladder trigger failed:', String(err));
    if (Date.now() - state.at >= HOUR) {
      state.at = Date.now() - HOUR + 5 * 60_000;
      await saveState(env, before);
    }
    return 'error: ' + String(err);
  }
}
