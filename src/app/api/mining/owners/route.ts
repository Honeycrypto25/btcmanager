export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

type SessionUser = { id?: string; isAdmin?: boolean };

const KEY = /^[a-z]{1,3}:[A-Za-z0-9]{20,100}:[\w.\-]{1,64}$/;

/** PUT { key, owners: [{ person, percent }] }: replaces the owners of one worker (admin only). An empty list removes them. */
export async function PUT(req: NextRequest) {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    let body: { key?: unknown; owners?: unknown };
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

    await db.$transaction([
        db.miningOwner.deleteMany({ where: { userId: user.id, key } }),
        ...(owners.length > 0 ? [db.miningOwner.createMany({ data: owners.map((o) => ({ userId: user.id as string, key, person: o.person, percent: o.percent })) })] : []),
    ]);
    return NextResponse.json({ ok: true });
}
