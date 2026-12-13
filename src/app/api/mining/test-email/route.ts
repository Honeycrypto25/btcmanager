export const runtime = "nodejs";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { sendTestBlockEmail } from "@/lib/mining/block-check";

type SessionUser = { id?: string; isAdmin?: boolean };

/** GET (admin only): sends a test "block found" email with made-up data to REPORT_EMAIL_TO. Open it in the browser while signed in. */
export async function GET() {
    const session = await getServerSession(authOptions);
    const user = session?.user as SessionUser | undefined;
    if (!user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!user.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const r = await sendTestBlockEmail(user.id);
    return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
