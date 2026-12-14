export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { COOKIE_TTL_S, LOCK_MS, MAX_ATTEMPTS, PASSWORD_MAX, TOKEN_RE, cookieName, lockMinutesLeft, signAccess, verifyPassword } from "@/lib/mining/share";

const GONE = { error: "This link is not valid anymore." };

/** POST { token, password }: checks the password of a share link and, when right, sets the access cookie. */
export async function POST(req: NextRequest) {
    let body: { token?: unknown; password?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const token = typeof body.token === "string" ? body.token : "";
    if (!TOKEN_RE.test(token)) return NextResponse.json(GONE, { status: 404 });
    const share = await db.miningShare.findUnique({ where: { token } });
    if (!share) return NextResponse.json(GONE, { status: 404 });

    const now = Date.now();
    const left = lockMinutesLeft(share.lockedUntil, now);
    if (left > 0) return NextResponse.json({ error: `Too many wrong passwords. Try again in ${left} min.` }, { status: 429 });
    if (share.lockedUntil) await db.miningShare.updateMany({ where: { id: share.id }, data: { lockedUntil: null, failedAttempts: 0 } }); // the lock has run out

    const password = typeof body.password === "string" ? body.password : "";
    if (!password || password.length > PASSWORD_MAX) return NextResponse.json({ error: "Wrong password." }, { status: 401 });

    // the attempt is counted before the check, so a burst of parallel guesses cannot all get through
    const counted = await db.miningShare.update({ where: { id: share.id }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true } });
    if (counted.failedAttempts > MAX_ATTEMPTS) {
        await db.miningShare.update({ where: { id: share.id }, data: { lockedUntil: new Date(now + LOCK_MS) } });
        return NextResponse.json({ error: `Too many wrong passwords. Try again in ${Math.round(LOCK_MS / 60000)} min.` }, { status: 429 });
    }

    if (!(await verifyPassword(password, share.passwordHash))) {
        if (counted.failedAttempts >= MAX_ATTEMPTS) {
            await db.miningShare.update({ where: { id: share.id }, data: { lockedUntil: new Date(now + LOCK_MS) } });
            return NextResponse.json({ error: `Too many wrong passwords. Try again in ${Math.round(LOCK_MS / 60000)} min.` }, { status: 429 });
        }
        const attemptsLeft = MAX_ATTEMPTS - counted.failedAttempts;
        return NextResponse.json({ error: `Wrong password. ${attemptsLeft} ${attemptsLeft === 1 ? "attempt" : "attempts"} left.` }, { status: 401 });
    }

    await db.miningShare.update({ where: { id: share.id }, data: { failedAttempts: 0, lockedUntil: null, lastOpenedAt: new Date() } });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(cookieName(share.id), signAccess(share, now), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: COOKIE_TTL_S });
    res.headers.set("Cache-Control", "no-store");
    return res;
}
