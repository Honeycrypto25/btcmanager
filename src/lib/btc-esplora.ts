/**
 * Esplora-compatible read API with fallbacks. mempool.space is sometimes unreachable from Vercel (connect timeouts),
 * and blockstream.info / mempool.emzy.de speak the same API, so each request tries the next host when one fails.
 */
const HOSTS = ["https://mempool.space/api", "https://blockstream.info/api", "https://mempool.emzy.de/api"];
const TIMEOUT_MS = 8000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let preferred = 0; // remember the host that worked last, so one dead host does not cost a timeout per request

export async function esploraGet<T>(path: string): Promise<T> {
    let lastErr: unknown;
    for (let round = 0; round < 2; round++) {
        for (let k = 0; k < HOSTS.length; k++) {
            const i = (preferred + k) % HOSTS.length;
            try {
                const res = await fetch(`${HOSTS[i]}${path}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
                if (res.ok) {
                    preferred = i;
                    return (await res.json()) as T;
                }
                lastErr = new Error(`${HOSTS[i]} answered ${res.status} for ${path}`);
            } catch (e) {
                lastErr = e;
            }
        }
        await sleep(800 * (round + 1));
    }
    throw lastErr instanceof Error ? lastErr : new Error("Nicio sursă blockchain nu a răspuns");
}
