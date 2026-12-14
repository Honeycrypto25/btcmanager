export const runtime = "nodejs";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getAddressHistory, getWorkerHistory } from "@/lib/mining/split";

const KEY = /^[a-z]{1,3}:[A-Za-z0-9]{20,100}:[\w.\-]{1,64}$/;

/** GET ?key=<worker key>&days=30: the hourly hashrate of one of the signed-in user's workers, as [hour ms, TH/s] pairs. */
export async function GET(req: NextRequest) {
    const session = await getServerSession(authOptions);
    const user = session?.user as { id?: string } | undefined;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (req.nextUrl.searchParams.get("all") === "1") return NextResponse.json({ addresses: await getAddressHistory(user.id) }, { headers: { "Cache-Control": "no-store" } });
    const key = req.nextUrl.searchParams.get("key") ?? "";
    if (!KEY.test(key)) return NextResponse.json({ error: "Invalid worker key" }, { status: 400 });
    const points = await getWorkerHistory(user.id, key, Number(req.nextUrl.searchParams.get("days")) || 30);
    return NextResponse.json({ points }, { headers: { "Cache-Control": "no-store" } });
}
