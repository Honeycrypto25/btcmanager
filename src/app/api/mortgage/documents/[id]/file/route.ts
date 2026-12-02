export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { getSignedMortgageDocumentUrl } from "@/lib/r2/mortgage";

/** GET: short-lived (5 min) signed R2 URL for an uploaded SA302. Admin-only. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions);
    const userId = (session?.user as any)?.id as string | undefined;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(session?.user as any)?.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { id } = await params;
    const record = await db.mortgageIncomeRecord.findUnique({ where: { id } });
    if (!record || record.userId !== userId || !record.objectKey) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    try {
        return NextResponse.json({ url: await getSignedMortgageDocumentUrl(record.objectKey) });
    } catch (err: any) {
        console.error("Failed to sign mortgage document URL", err);
        return NextResponse.json({ error: err.message || "Nu s-a putut genera link-ul." }, { status: 500 });
    }
}
