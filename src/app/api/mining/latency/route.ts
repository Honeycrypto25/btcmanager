export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { COUNTRIES, MAX_POOLS, keyOf, parseAddress, type Pool, type Sample, type Samples } from "@/lib/mining/latency";
import { history, listPools, overview, savePools, saveSamples } from "@/lib/mining/latency-store";

type SessionUser = { id?: string; isAdmin?: boolean; allowedSections?: string[] };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** null when the user may go on. Everyone with the Bitcoin section can look; only the admin can change something. */
async function refuse(write: boolean): Promise<NextResponse | null> {
    const user = (await getServerSession(authOptions))?.user as SessionUser | undefined;
    if (!user?.id) return fail("Unauthorized", 401);
    if (user.isAdmin || (!write && user.allowedSections?.includes("btc"))) return null;
    return fail("Forbidden", 403);
}

function sample(raw: unknown): Sample | null {
    const s = raw as Partial<Sample> | null | undefined;
    const time = (v: unknown) => v === null || (typeof v === "number" && v > 0 && v < 60_000);
    const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 50;
    if (!s || ![s.ms, s.low, s.high].every(time) || ![s.answered, s.asked].every(count)) return null;
    return { ms: s.ms!, low: s.low!, high: s.high!, answered: s.answered!, asked: s.asked! };
}

/** GET: the pools with their last test and averages; ?pool=host:port&days=1|7|30: the history of one pool. */
export async function GET(req: NextRequest) {
    const no = await refuse(false);
    if (no) return no;
    const wanted = req.nextUrl.searchParams.get("pool");
    if (wanted === null) return NextResponse.json(await overview());
    const pool = parseAddress(wanted);
    const days = Number(req.nextUrl.searchParams.get("days"));
    if (!pool || ![1, 7, 30].includes(days)) return fail("Invalid request", 400);
    return NextResponse.json({ points: await history(pool, days) });
}

/** POST { address, name }: adds a pool. */
export async function POST(req: NextRequest) {
    const no = await refuse(true);
    if (no) return no;
    const body = (await req.json().catch(() => null)) as { address?: unknown; name?: unknown } | null;
    const found = typeof body?.address === "string" ? parseAddress(body.address) : null;
    if (!found) return fail("Write the address like this: pool.example.com:3333", 400);
    const pools = await listPools();
    if (pools.some((p) => keyOf(p) === keyOf(found))) return fail("This pool is already in the list.", 409);
    if (pools.length >= MAX_POOLS) return fail(`The list can hold ${MAX_POOLS} pools. Remove one first.`, 409);
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 40) : "";
    const pool: Pool = { ...found, name: name || found.host };
    await savePools([...pools, pool]);
    return NextResponse.json({ pool });
}

/** DELETE ?pool=host:port: removes a pool. */
export async function DELETE(req: NextRequest) {
    const no = await refuse(true);
    if (no) return no;
    const wanted = req.nextUrl.searchParams.get("pool");
    const pools = await listPools();
    const left = pools.filter((p) => keyOf(p) !== wanted);
    if (left.length === pools.length) return fail("This pool is not in the list.", 404);
    if (!left.length) return fail("Keep at least one pool in the list.", 409);
    await savePools(left);
    return NextResponse.json({ ok: true });
}

/** PUT { pool: "host:port", samples }: saves a test made with the "Test now" button. */
export async function PUT(req: NextRequest) {
    const no = await refuse(true);
    if (no) return no;
    const body = (await req.json().catch(() => null)) as { pool?: unknown; samples?: Record<string, unknown> } | null;
    const pool = (await listPools()).find((p) => keyOf(p) === body?.pool);
    if (!pool) return fail("This pool is not in the list.", 404);
    const samples: Partial<Samples> = {};
    for (const { code } of COUNTRIES) {
        const s = sample(body?.samples?.[code]);
        if (!s) return fail("Invalid result", 400);
        samples[code] = s;
    }
    await saveSamples(pool, samples as Samples);
    return NextResponse.json({ ok: true });
}
