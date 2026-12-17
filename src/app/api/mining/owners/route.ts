export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { closePeriod } from "@/lib/mining/split";
import { keyParts, newPeople } from "@/lib/mining/split-math";

type SessionUser = { id?: string; isAdmin?: boolean };

const KEY = /^[a-z]{1,3}:[A-Za-z0-9]{20,100}:[\w.\-]{1,64}$/;

/**
 * PUT { key, owners: [{ person, percent }], newPeriod? }: replaces the owners of one worker (admin only). An empty list removes them.
 *
 * A name that is not an owner anywhere on the worker's reward address yet is a new person: then the current period must be closed first
 * (what everybody had is saved and everybody starts from zero), so a person who joins later does not start behind.
 *   newPeriod omitted -> 409 { error: "new-person", people } and nothing is saved, the page asks the user;
 *   newPeriod: true   -> the period is closed, then the owners are saved;
 *   newPeriod: false  -> the owners are saved and the period goes on (for example when a name was only retyped).
 * The first owners ever set on an address are not a new person: there is nobody to be fair to yet.
 */
export async function PUT(req: NextRequest) {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    let body: { key?: unknown; owners?: unknown; newPeriod?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const key = typeof body.key === "string" ? body.key : "";
    if (!KEY.test(key)) return NextResponse.json({ error: "Invalid worker key" }, { status: 400 });
    if (!Array.isArray(body.owners) || body.owners.length > 10) return NextResponse.json({ error: "Up to 10 owners" }, { status: 400 });

    const owners: { person: string; percent: number }[] = [];
    for (const o of body.owners as { person?: unknown; percent?: unknown }[]) {
        const person = typeof o?.person === "string" ? o.person.trim().slice(0, 40) : "";
        const percent = Number(o?.percent);
        if (!person || !(percent > 0 && percent <= 100)) return NextResponse.json({ error: "Each owner needs a name and a percent between 0 and 100" }, { status: 400 });
        if (owners.some((x) => x.person.toLowerCase() === person.toLowerCase())) return NextResponse.json({ error: `"${person}" is listed twice` }, { status: 400 });
        owners.push({ person, percent });
    }
    if (owners.length > 0) {
        const sum = owners.reduce((a, o) => a + o.percent, 0);
        if (Math.abs(sum - 100) > 0.5) return NextResponse.json({ error: `The percentages add up to ${sum.toFixed(1)}, not 100` }, { status: 400 });
    }

    const address = keyParts(key).address;
    const existing = await db.miningOwner.findMany({ where: { userId: user.id, key: { contains: `:${address}:` } }, select: { person: true } });
    const fresh = newPeople(existing.map((e) => e.person), owners.map((o) => o.person));
    if (fresh.length > 0) {
        const newPeriod = typeof body.newPeriod === "boolean" ? body.newPeriod : undefined;
        if (newPeriod === undefined) return NextResponse.json({ error: "new-person", people: fresh }, { status: 409 });
        if (newPeriod) await closePeriod(user.id, address, "new-person", fresh.join(", ")); // before the owners change: it saves them as they are now
    }

    await db.$transaction([
        db.miningOwner.deleteMany({ where: { userId: user.id, key } }),
        ...(owners.length > 0 ? [db.miningOwner.createMany({ data: owners.map((o) => ({ userId: user.id as string, key, person: o.person, percent: o.percent })) })] : []),
    ]);
    return NextResponse.json({ ok: true });
}
