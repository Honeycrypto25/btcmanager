export const runtime = "nodejs";
export const maxDuration = 30;
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

// The pools' stats APIs don't allow requests from other websites' pages, so the
// browser asks this route and the server fetches them. Only fixed upstream
// URLs are ever requested (the address is validated first), and it needs a
// signed-in session. No database access: the session is a JWT.

const ADDR = /^(bc1[ac-hj-np-z02-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/i;
const TIMEOUT_MS = 12000;

async function upstream(url: string): Promise<{ status: number; text: string } | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            cache: "no-store",
            signal: ctl.signal,
            headers: { accept: "application/json,text/plain,*/*", "user-agent": "evama-mining/1.0" },
        });
        return { status: res.status, text: await res.text() };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function GET(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const params = new URL(req.url).searchParams;
    const kind = params.get("t");

    if (kind === "diff") {
        const r = await upstream("https://blockchain.info/q/getdifficulty");
        let text = r && r.status === 200 && Number(r.text) > 0 ? r.text : null;
        if (!text) {
            // blockchain.info fails at times: every recent block on mempool.space carries the difficulty too
            const m = await upstream("https://mempool.space/api/v1/blocks");
            try {
                const d = m && m.status === 200 ? Number((JSON.parse(m.text) as { difficulty?: number }[])[0]?.difficulty) : 0;
                if (d > 0) text = String(d);
            } catch {
                // not JSON: reported as unavailable below
            }
        }
        if (!text) return NextResponse.json({ error: "difficulty unavailable" }, { status: 502 });
        return new NextResponse(text, { status: 200, headers: { "content-type": "text/plain" } });
    }

    if (kind === "stats") {
        const pool = params.get("pool");
        const addr = (params.get("addr") ?? "").trim();
        if ((pool !== "ck" && pool !== "pp" && pool !== "at" && pool !== "ms") || !ADDR.test(addr)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
        const url =
            pool === "ck"
                ? `https://solo.ckpool.org/users/${addr}`
                : pool === "at"
                  ? `https://w9hv08n3kh.execute-api.us-east-1.amazonaws.com/prod/api/v2/dashboard/${addr}` // the API AtlasPool's own dashboard uses
                  : pool === "ms"
                    ? `https://solo.mineshop.eu/api/miner.php?wallet=${addr}` // the API behind Mineshop's own miner page, same format as ckpool
                    : `https://public-pool.io:40557/api/client/${addr}`;
        const r = await upstream(url);
        if (!r) return NextResponse.json({ error: "pool unreachable" }, { status: 502 });
        if (r.status === 404) return NextResponse.json({ error: "no data for this address" }, { status: 404 });
        if (r.status !== 200) return NextResponse.json({ error: `pool replied ${r.status}` }, { status: 502 });
        try {
            return NextResponse.json(JSON.parse(r.text));
        } catch {
            return NextResponse.json({ error: "pool did not return JSON" }, { status: 502 });
        }
    }

    return NextResponse.json({ error: "Bad request" }, { status: 400 });
}
