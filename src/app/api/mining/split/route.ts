export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getSplitView, recordWork } from "@/lib/mining/split";

type SessionUser = { id?: string; isAdmin?: boolean };

async function currentUser(): Promise<SessionUser | null> {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    return user?.id ? user : null;
}

/** GET: work and owners per address, and the share of each person. ?live=1 reads the pools' current hashrate. */
export async function GET(req: NextRequest) {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const live = req.nextUrl.searchParams.get("live") === "1";
    const view = await getSplitView(user.id, { live });
    return NextResponse.json({ canEdit: !!user.isAdmin, live: view.live, asOf: view.asOf, addresses: view.addresses, found: view.found });
}

/** POST: take the hourly sample now (admin only). Workers already sampled this hour are skipped, so it is safe to press often. */
export async function POST() {
    const user = await currentUser();
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json(await recordWork());
}
