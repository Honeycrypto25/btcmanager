// Cloudflare Worker: third trigger for the Solana ladder (besides GitHub Actions and cron-job.org).
// Runs every minute (Cron Trigger "* * * * *") and calls the app with ?smart=1. The app decides by itself:
// in a calm market it syncs at most every ~25 minutes (and only if the other triggers were quiet); when the SOL
// price is within LADDER_FAST_PCT % (default 4) of a resting buy order it syncs on every call, i.e. every minute.
//
// Settings (Workers → this worker → Settings → Variables and Secrets):
//   APP_URL      e.g. https://www.evama.net          (text, no trailing slash)
//   CRON_SECRET  same value as CRON_SECRET in Vercel (secret)

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(run(env));
  },
  // Opening the worker URL in a browser runs it once, to test (it still needs the secrets to be set).
  async fetch(_request, env) {
    const out = await run(env);
    return new Response(out, { headers: { "content-type": "text/plain; charset=utf-8" } });
  },
};

async function run(env) {
  if (!env.APP_URL || !env.CRON_SECRET) return "APP_URL or CRON_SECRET is missing";
  try {
    const res = await fetch(`${env.APP_URL}/api/cron/solana-ladder-sync?trigger=cloudflare&smart=1`, {
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      signal: AbortSignal.timeout(280000),
    });
    const text = await res.text();
    const line = `${res.status} ${text.slice(0, 300)}`;
    if (!res.ok) console.error("ladder trigger:", line);
    return line;
  } catch (err) {
    console.error("ladder trigger failed:", String(err));
    return `error: ${String(err)}`;
  }
}
