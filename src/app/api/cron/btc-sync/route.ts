export const runtime = "nodejs";
export const maxDuration = 300;

import { NextRequest, NextResponse } from "next/server";
import { syncAllBitcoinWallets } from "@/lib/btc-ledger";
import { sendBtcMovementAlerts } from "@/lib/btc-alerts";
import { expirePageCache } from "@/lib/page-cache";

/**
 * Scans every tracked Bitcoin wallet (Ledger xpub/zpub accounts and single addresses), stores new movements and emails
 * an alert for each new one. Called every 30 minutes by the GitHub Actions workflow (same CRON_SECRET as the other crons).
 */
export async function GET(req: NextRequest) {
    const authHeader = req.headers.get("authorization");
    if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const results = await syncAllBitcoinWallets();
    const alert = await sendBtcMovementAlerts().catch((e) => ({ sent: 0, error: e instanceof Error ? e.message : String(e) }));
    if (results.some((r) => r.newMovements > 0)) expirePageCache();
    return NextResponse.json({ results, alert });
}
