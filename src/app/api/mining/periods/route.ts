export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { closePeriod, getPeriods } from "@/lib/mining/split";

type SessionUser = { id?: string; isAdmin?: boolean };

async function currentUser(): Promise<SessionUser | null> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    return user?.id ? user : null;
}

/** GET: the closed periods (what each person had when a period ended), newest first. */
export async function GET() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.json({ periods: await getPeriods(user.id) }, { headers: { "Cache-Control": "no-store" } });
}

/** POST { address }: closes the current period of one reward address now and starts everybody from zero (admin only). */
export async function POST(req: NextRequest) {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    let body: { address?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    const address = typeof body.address === "string" ? body.address : "";
    if (!/^[A-Za-z0-9]{20,100}$/.test(address)) return NextResponse.json({ error: "Invalid address" }, { status: 400 });
    return NextResponse.json(await closePeriod(user.id, address, "manual", null));
}
