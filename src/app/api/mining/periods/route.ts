export const runtime = "nodejs";
import { NextResponse } from "next/server";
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

/** POST: closes the current period now and starts everybody from zero (admin only). */
export async function POST() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json(await closePeriod(user.id, "manual", null));
}
