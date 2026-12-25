export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

const POOLS = new Set(["ck", "de", "fr", "eu", "st", "pp", "at", "ms", "md"]);
const ADDR = /^(bc1[ac-hj-np-z02-9]{11,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/i;
const MAX_MINERS = 50;

type SessionUser = { id?: string; isAdmin?: boolean };

async function currentUser(): Promise<SessionUser | null> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    return user?.id ? user : null;
}

/** GET: the tracked miners, in display order. */
export async function GET() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const rows = await db.miningMiner.findMany({ where: { userId: user.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    return NextResponse.json({ miners: rows.map((r) => ({ addr: r.address, pool: r.pool, name: r.name, rec: r.bestShare })) });
}

/** PUT: replace the whole list (admin only). Miners removed here also lose their stored history. */
export async function PUT(req: NextRequest) {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const userId = user.id;

    let body: { miners?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (!Array.isArray(body.miners) || body.miners.length > MAX_MINERS) {
        return NextResponse.json({ error: "Invalid miners list" }, { status: 400 });
    }

    const seen = new Set<string>();
    // The best share is a record that only goes up, per address: keep the highest of what is stored (any pool) and what the page sends.
    const stored = await db.miningMiner.findMany({ where: { userId }, select: { address: true, bestShare: true } });
    const record = new Map<string, number>();
    for (const s of stored) record.set(s.address, Math.max(record.get(s.address) ?? 0, s.bestShare));
    const miners: { address: string; pool: string; name: string; sortOrder: number; bestShare: number }[] = [];
    for (const raw of body.miners as { addr?: unknown; pool?: unknown; name?: unknown; rec?: unknown }[]) {
        const address = typeof raw?.addr === "string" ? raw.addr.trim() : "";
        const pool = typeof raw?.pool === "string" ? raw.pool : "";
        const name = typeof raw?.name === "string" ? raw.name.trim().slice(0, 60) : "";
        if (!ADDR.test(address) || !POOLS.has(pool)) return NextResponse.json({ error: "Invalid miner" }, { status: 400 });
        const key = `${pool}:${address}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const sent = typeof raw?.rec === "number" && Number.isFinite(raw.rec) && raw.rec > 0 ? raw.rec : 0;
        const best = Math.max(sent, record.get(address) ?? 0);
        record.set(address, best);
        miners.push({ address, pool, name, sortOrder: miners.length, bestShare: best });
    }

    const keys = [...seen, "total"];
    await db.$transaction([
        db.miningMiner.deleteMany({
            where: { userId, NOT: miners.length ? { OR: miners.map((m) => ({ address: m.address, pool: m.pool })) } : undefined },
        }),
        ...miners.map((m) =>
            db.miningMiner.upsert({
                where: { userId_address_pool: { userId, address: m.address, pool: m.pool } },
                create: { userId, ...m },
                update: { name: m.name, sortOrder: m.sortOrder, bestShare: m.bestShare },
            }),
        ),
        db.miningPoint.deleteMany({ where: { userId, key: { notIn: keys } } }),
    ]);
    return NextResponse.json({ ok: true });
}
