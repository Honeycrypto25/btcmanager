import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "crypto";

/**
 * Read-only share links for the Mining split page.
 *
 * - The link holds a random secret token (192 bits), so it cannot be guessed.
 * - The page asks for a password. It is stored only as a scrypt hash.
 * - A right password gives an httpOnly cookie, signed with NEXTAUTH_SECRET, valid 12 hours. It stops working
 *   when the link is deleted or the password is changed (the signature covers the password hash).
 * - Five wrong passwords lock the link for 15 minutes.
 * Nothing here can write: the data route only reads, and the owner editing route still needs the admin session.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 100;
export const MAX_ATTEMPTS = 5;
export const LOCK_MS = 15 * 60 * 1000;
export const COOKIE_TTL_S = 12 * 60 * 60;
export const MAX_LINKS = 10;

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const scrypt = (pw: string, salt: Buffer, keylen: number) =>
    new Promise<Buffer>((resolve, reject) => {
        (scryptCb as unknown as (p: string, s: Buffer, k: number, o: typeof SCRYPT, cb: (e: Error | null, d: Buffer) => void) => void)(pw, salt, keylen, SCRYPT, (e, d) => (e ? reject(e) : resolve(d)));
    });

export const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
export const newToken = () => randomBytes(24).toString("base64url");

/** null when the password is acceptable, otherwise the reason. */
export function checkPasswordRules(pw: unknown): string | null {
    if (typeof pw !== "string") return "Password is required";
    if (pw.length < PASSWORD_MIN) return `The password needs at least ${PASSWORD_MIN} characters`;
    if (pw.length > PASSWORD_MAX) return `The password can have at most ${PASSWORD_MAX} characters`;
    return null;
}

export async function hashPassword(pw: string): Promise<string> {
    const salt = randomBytes(16);
    const h = await scrypt(pw, salt, 32);
    return `s1$${salt.toString("hex")}$${h.toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
    const [v, saltHex, hashHex] = stored.split("$");
    if (v !== "s1" || !saltHex || !hashHex) return false;
    const h = await scrypt(pw, Buffer.from(saltHex, "hex"), 32);
    const expected = Buffer.from(hashHex, "hex");
    return expected.length === h.length && timingSafeEqual(expected, h);
}

// ---------- access cookie

export const cookieName = (shareId: string) => `msh_${shareId}`;

function secret(): string {
    const s = process.env.NEXTAUTH_SECRET;
    if (!s) throw new Error("NEXTAUTH_SECRET is not set");
    return s;
}
const fingerprint = (passwordHash: string) => passwordHash.split("$")[2]?.slice(0, 16) ?? "";
const mac = (payload: string) => createHmac("sha256", secret()).update(payload).digest("hex");

type ShareKey = { id: string; passwordHash: string };

/** The cookie value for someone who typed the right password: "<expiry seconds>.<signature>". */
export function signAccess(share: ShareKey, now = Date.now()): string {
    const exp = Math.floor(now / 1000) + COOKIE_TTL_S;
    return `${exp}.${mac(`${share.id}.${exp}.${fingerprint(share.passwordHash)}`)}`;
}

export function verifyAccess(share: ShareKey, value: string | undefined | null, now = Date.now()): boolean {
    if (!value) return false;
    const [expS, sig] = value.split(".");
    const exp = Number(expS);
    if (!Number.isFinite(exp) || !sig || exp * 1000 < now) return false;
    const a = Buffer.from(sig);
    const b = Buffer.from(mac(`${share.id}.${exp}.${fingerprint(share.passwordHash)}`));
    return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- brute force lock

/** Minutes left of the lock, 0 when it is not locked. */
export function lockMinutesLeft(lockedUntil: Date | null | undefined, now = Date.now()): number {
    if (!lockedUntil) return 0;
    const ms = lockedUntil.getTime() - now;
    return ms > 0 ? Math.ceil(ms / 60000) : 0;
}
