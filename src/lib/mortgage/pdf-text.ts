import "server-only";

/** Plain text of a PDF, pages joined with newlines. Uses unpdf (serverless
 * PDF.js build with the worker inlined) for the same reason as
 * lib/vanguard/transactions-pdf.ts — plain pdfjs-dist can't load its worker
 * on Vercel once Turbopack bundles it. */
export async function extractPdfText(buffer: Buffer): Promise<string> {
    const { getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(buffer));
    let all = "";
    for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        all += (content.items as any[]).map((it) => it.str ?? "").join(" ") + "\n";
    }
    return all;
}
