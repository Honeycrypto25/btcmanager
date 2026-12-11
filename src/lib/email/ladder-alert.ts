import "server-only";
import { Resend } from "resend";
import { db } from "@/lib/db";

/**
 * Emails the owner when the Solana ladder needs attention: the bot wallet's SOL fell under the reserve, or a
 * collateral deposit keeps failing. Each kind of alert is sent at most once every 6 hours (the previous alert is
 * remembered as a BotRun row, bot "LADDER_ALERT", so no new table is needed). LADDER_ALERT_EMAIL=0 turns it off.
 * Never throws: an alert must not break the sync that raised it.
 */

const COOLDOWN_MS = 6 * 3600_000;

export type LadderAlertKind = "LOW_SOL" | "DEPOSIT_FAILING";

export async function sendLadderAlert(userId: string, kind: LadderAlertKind, subject: string, lines: string[]): Promise<boolean> {
    try {
        if (process.env.LADDER_ALERT_EMAIL === "0") return false;
        const recent = await db.botRun.findFirst({ where: { userId, bot: "LADDER_ALERT", message: kind, runAt: { gt: new Date(Date.now() - COOLDOWN_MS) } } });
        if (recent) return false;
        const apiKey = process.env.RESEND_API_KEY;
        const to = process.env.REPORT_EMAIL_TO;
        if (!apiKey || !to) return false;
        const from = process.env.REPORT_EMAIL_FROM ?? "Portfolio <reports@evama.net>";
        const html = `<div style="font-family:Helvetica,Arial,sans-serif;color:#111"><h2>${subject}</h2>${lines.map((l) => `<p>${l}</p>`).join("")}<p style="color:#666;font-size:12px">Solana · Plan de cumpărare pe scădere. Următoarea alertă de acest tip vine peste cel puțin 6 ore.</p></div>`;
        const res = await new Resend(apiKey).emails.send({ from, to, subject, html });
        if (res.error) {
            console.warn("[ladder-alert] send failed:", res.error.message);
            return false;
        }
        await db.botRun.create({ data: { userId, bot: "LADDER_ALERT", status: "warn", message: kind } });
        await db.botRun.deleteMany({ where: { userId, bot: "LADDER_ALERT", runAt: { lt: new Date(Date.now() - 30 * 86400_000) } } });
        return true;
    } catch (err) {
        console.warn("[ladder-alert] failed:", (err as Error).message);
        return false;
    }
}
