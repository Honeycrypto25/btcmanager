export const runtime = "nodejs";
// A Ledger account scan (many addresses) can take a while.
export const maxDuration = 300;
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { syncAllBitcoinWallets } from "@/lib/btc-ledger";
import { isExtendedPublicKey, parseExtendedPublicKey } from "@/lib/btc-xpub";
import { sendBtcMovementAlerts } from "@/lib/btc-alerts";
import { expirePageCache } from "@/lib/page-cache";

function unauthorized(req?: NextRequest) {
    if (req) {
        console.warn("Wallet API unauthorized", {
            host: req.headers.get("host"),
            forwardedHost: req.headers.get("x-forwarded-host"),
            forwardedProto: req.headers.get("x-forwarded-proto"),
            nextAuthUrl: process.env.NEXTAUTH_URL,
            hasSessionToken:
                req.cookies.has("next-auth.session-token") ||
                req.cookies.has("__Secure-next-auth.session-token"),
        });
    }

    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** GET: List all wallets */
export async function GET(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session) return unauthorized(req);

    const wallets = await db.bitcoinWallet.findMany({
        include: { _count: { select: { transactions: true } } },
        orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json(wallets);
}

// Validare format adresă Bitcoin: Legacy (1...), SegWit (3...), Bech32 (bc1...)
function isValidBitcoinAddress(address: string): boolean {
    return /^(1[a-km-zA-HJ-NP-Z1-9]{25,34}|3[a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[a-z0-9]{6,87})$/.test(address);
}

/** POST: Add a new wallet */
export async function POST(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session) return unauthorized(req);
    if (!(session.user as any).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    try {
        const { name, address } = await req.json();
        if (!name || !address) return NextResponse.json({ error: "Missing fields" }, { status: 400 });

        const normalizedAddress = address.trim();

        let data: { name: string; address: string; kind?: string; scriptType?: string };
        if (isExtendedPublicKey(normalizedAddress)) {
            // Ledger account: xpub (legacy), ypub (SegWit compatible) or zpub (native SegWit). View-only key.
            let parsed;
            try {
                parsed = parseExtendedPublicKey(normalizedAddress);
            } catch (e) {
                return NextResponse.json({ error: e instanceof Error ? e.message : "Cheie publică invalidă" }, { status: 400 });
            }
            // An "xpub" does not tell which address type the Ledger account uses; the sync detects it.
            data = { name, address: normalizedAddress, kind: "XPUB", scriptType: normalizedAddress.startsWith("xpub") ? "auto" : parsed.type };
        } else if (/^[xyztuv]prv/i.test(normalizedAddress) || normalizedAddress.split(/\s+/).length >= 12) {
            return NextResponse.json({ error: "Ai introdus o cheie privată sau un seed. Nu face asta niciodată: folosește doar cheia PUBLICĂ (xpub/zpub)." }, { status: 400 });
        } else if (!isValidBitcoinAddress(normalizedAddress)) {
            expirePageCache(); // the change must show on the cached pages
            return NextResponse.json({ error: "Invalid Bitcoin address format (sau xpub/ypub/zpub invalid)" }, { status: 400 });
        } else {
            data = { name, address: normalizedAddress };
        }
        const wallet = await db.bitcoinWallet.create({ data });
        const results = await syncAllBitcoinWallets();
        await sendBtcMovementAlerts().catch(() => undefined);

        expirePageCache(); // the change must show on the cached pages

        return NextResponse.json({ wallet, sync: results.find((r) => r.walletId === wallet.id) ?? null });
    } catch (err: any) {
        console.error("Failed to create wallet", err);
        if (err.code === 'P2002') return NextResponse.json({ error: "Address already exists" }, { status: 400 });
        expirePageCache(); // the change must show on the cached pages
        return NextResponse.json({ error: err.message || "Failed to create wallet" }, { status: 500 });
    }
}

/** DELETE: Remove a wallet */
export async function DELETE(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session) return unauthorized(req);
    if (!(session.user as any).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    try {
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');
        if (!id) return NextResponse.json({ error: "Missing ID" }, { status: 400 });

        await db.bitcoinWallet.delete({ where: { id } });
        expirePageCache(); // the change must show on the cached pages
        return NextResponse.json({ success: true });
    } catch (err) {
        console.error("Failed to delete wallet", err);
        expirePageCache(); // the change must show on the cached pages
        return NextResponse.json({ error: "Failed to delete wallet" }, { status: 500 });
    }
}

/** PUT: Sync a wallet or all wallets */
export async function PUT(req: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session) return unauthorized(req);
    if (!(session.user as any).isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    try {
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');

        // Always scans every wallet: a transfer between two of your own wallets can only be recognised when all are known.
        const all = await syncAllBitcoinWallets();
        await sendBtcMovementAlerts().catch(() => undefined);
        expirePageCache(); // the change must show on the cached pages

        if (id) {
            const mine = all.find((r) => r.walletId === id);
            if (!mine) return NextResponse.json({ error: "Wallet not found" }, { status: 404 });
            return NextResponse.json({ success: mine.ok, ...mine });
        }

        return NextResponse.json({
            success: all.every((r) => r.ok),
            added: all.reduce((sum, r) => sum + r.newMovements, 0),
            failed: all.filter((r) => !r.ok).length,
            results: all,
        });
    } catch (err) {
        console.error("Sync error:", err);
        expirePageCache(); // the change must show on the cached pages
        return NextResponse.json({ error: "Failed to sync wallets" }, { status: 500 });
    }
}
