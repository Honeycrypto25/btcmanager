import { Resend } from "resend";
import { db } from "./db";
import { logEmail } from "./email/email-log";

const LABEL: Record<string, string> = {
    IN: "Intrare",
    OUT: "Ieșire",
    INTERNAL_IN: "Transfer intern (primit)",
    INTERNAL_OUT: "Transfer intern (trimis)",
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** One email for all new (not yet notified) Bitcoin movements. Marks them as notified only when the email went out. */
export async function sendBtcMovementAlerts(): Promise<{ sent: number; error?: string }> {
    const events = await db.bitcoinTxEvent.findMany({ where: { notifiedAt: null }, include: { wallet: { select: { name: true } } }, orderBy: { timestamp: "asc" } });
    if (events.length === 0) return { sent: 0 };

    const apiKey = process.env.RESEND_API_KEY;
    const to = process.env.REPORT_EMAIL_TO;
    if (!apiKey || !to) return { sent: 0, error: "RESEND_API_KEY sau REPORT_EMAIL_TO lipsește" };

    const rows = events
        .map((e) => {
            const usd = e.priceAtTime ? ` (~$${(e.amountBtc * e.priceAtTime).toLocaleString("en-US", { maximumFractionDigits: 0 })})` : "";
            const sign = e.direction === "IN" || e.direction === "INTERNAL_IN" ? "+" : "−";
            return `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(e.wallet.name)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${LABEL[e.direction] ?? e.direction}${e.confirmed ? "" : " (neconfirmat)"}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right">${sign}${e.amountBtc.toFixed(8)} BTC${usd}</td><td style="padding:6px 10px;border-bottom:1px solid #eee"><a href="https://mempool.space/tx/${e.txid}">tx</a></td></tr>`;
        })
        .join("");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px"><p><strong>${events.length} mișcări noi</strong> în portofelele Bitcoin:</p><table style="border-collapse:collapse">${rows}</table></div>`;
    const subject = `Bitcoin: ${events.length} ${events.length === 1 ? "mișcare nouă" : "mișcări noi"} în portofele`;

    try {
        const resend = new Resend(apiKey);
        const result = await resend.emails.send({ from: process.env.REPORT_EMAIL_FROM ?? "Portfolio <reports@evama.net>", to, subject, html });
        if (result.error) {
            await logEmail({ type: "BTC_MOVEMENT", chain: "Bitcoin", subject, recipient: to, status: "FAILED", errorMessage: result.error.message });
            return { sent: 0, error: result.error.message };
        }
        await db.bitcoinTxEvent.updateMany({ where: { id: { in: events.map((e) => e.id) } }, data: { notifiedAt: new Date() } });
        await logEmail({ type: "BTC_MOVEMENT", chain: "Bitcoin", subject, recipient: to, status: "SENT" });
        return { sent: events.length };
    } catch (e) {
        return { sent: 0, error: e instanceof Error ? e.message : String(e) };
    }
}
