export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_LINKS, checkPasswordRules, hashPassword, lockMinutesLeft, newToken } from "@/lib/mining/share";

type SessionUser = { id?: string; isAdmin?: boolean };

/** Share links are managed by the admin only. */
async function admin(): Promise<{ id: string } | NextResponse> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return { id: user.id };
}
const labelOf = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 60) || null : null);

/** GET: the links of this account (never the password). */
export async function GET() {
    const a = await admin();
    if (a instanceof NextResponse) return a;
    const rows = await db.miningShare.findMany({ where: { userId: a.id }, orderBy: { createdAt: "desc" } });
    return NextResponse.json({
        links: rows.map((r) => ({ id: r.id, label: r.label, token: r.token, createdAt: r.createdAt, lastOpenedAt: r.lastOpenedAt, locked: lockMinutesLeft(r.lockedUntil) > 0 })),
    });
}

/** POST { label?, password }: creates a link. The password is returned nowhere: only its hash is stored. */
export async function POST(req: NextRequest) {
    const a = await admin();
    if (a instanceof NextResponse) return a;
    let body: { label?: unknown; password?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const bad = checkPasswordRules(body.password);
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
    if ((await db.miningShare.count({ where: { userId: a.id } })) >= MAX_LINKS) return NextResponse.json({ error: `At most ${MAX_LINKS} links. Delete one first.` }, { status: 400 });
    const created = await db.miningShare.create({
        data: { userId: a.id, label: labelOf(body.label), token: newToken(), passwordHash: await hashPassword(body.password as string) },
    });
    return NextResponse.json({ id: created.id, label: created.label, token: created.token, createdAt: created.createdAt });
}

/** PATCH { id, password?, label? }: a new password logs everybody out and clears a lock. */
export async function PATCH(req: NextRequest) {
    const a = await admin();
    if (a instanceof NextResponse) return a;
    let body: { id?: unknown; password?: unknown; label?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    if (typeof body.id !== "string") return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const data: { passwordHash?: string; failedAttempts?: number; lockedUntil?: null; label?: string | null } = {};
    if (body.password !== undefined) {
        const bad = checkPasswordRules(body.password);
        if (bad) return NextResponse.json({ error: bad }, { status: 400 });
        data.passwordHash = await hashPassword(body.password as string);
        data.failedAttempts = 0;
        data.lockedUntil = null;
    }
    if (body.label !== undefined) data.label = labelOf(body.label);
    if (Object.keys(data).length === 0) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
    const r = await db.miningShare.updateMany({ where: { id: body.id, userId: a.id }, data });
    return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** DELETE ?id=: the link stops working at once. */
export async function DELETE(req: NextRequest) {
    const a = await admin();
    if (a instanceof NextResponse) return a;
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const r = await db.miningShare.deleteMany({ where: { id, userId: a.id } });
    return r.count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
