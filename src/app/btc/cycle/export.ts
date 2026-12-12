// Browser-only helpers: copy things to the clipboard (as a picture or as a table).

import { durLong, fmtUsd, pct, type GrowthCell } from "@/lib/btc-cycles";

export type CopyResult = "copied" | "text" | "downloaded" | "blocked" | "error";

export const COPY_MESSAGES: Record<CopyResult, string> = {
    copied: "✓ Copied",
    text: "✓ Copied (text)",
    downloaded: "Clipboard blocked: PNG downloaded",
    blocked: "Clipboard blocked",
    error: "Could not copy",
};

const BG = "#181714"; // app card background
const FONT = "-apple-system,Segoe UI,Roboto,sans-serif";

function download(blob: Blob, filename: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Picture to the clipboard; if the browser refuses, the PNG is downloaded instead. */
export async function copyPngBlob(blob: Blob, filename: string): Promise<CopyResult> {
    try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        return "copied";
    } catch {
        download(blob, filename);
        return "downloaded";
    }
}

/** Table (HTML) + plain text (tab separated) to the clipboard. */
export async function copyRich(html: string, text: string): Promise<CopyResult> {
    try {
        await navigator.clipboard.write([
            new ClipboardItem({
                "text/html": new Blob([html], { type: "text/html" }),
                "text/plain": new Blob([text], { type: "text/plain" }),
            }),
        ]);
        return "copied";
    } catch {
        try {
            await navigator.clipboard.writeText(text);
            return "text";
        } catch {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try {
                ok = document.execCommand("copy");
            } catch {
                ok = false;
            }
            ta.remove();
            return ok ? "text" : "blocked";
        }
    }
}

function canvasToBlob(cv: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png"));
}

/** Renders a (React-drawn) SVG to a PNG at 2x, on the app background. */
export async function svgToPng(svg: SVGSVGElement, width: number, height: number): Promise<Blob> {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));
    clone.removeAttribute("style");
    clone.removeAttribute("class");
    const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bg.setAttribute("width", String(width));
    bg.setAttribute("height", String(height));
    bg.setAttribute("fill", BG);
    clone.insertBefore(bg, clone.firstChild);
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    await new Promise<void>((ok, no) => {
        img.onload = () => ok();
        img.onerror = () => no(new Error("svg render failed"));
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    });
    const cv = document.createElement("canvas");
    cv.width = width * 2;
    cv.height = height * 2;
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
    return canvasToBlob(cv);
}

export type GrowthData = { heads: string[]; bottoms: GrowthCell[]; aths: GrowthCell[] };

const cellParts = (c: GrowthCell) => ({
    pct: pct(c.pct, 0) + (c.open ? "*" : ""),
    prices: `${fmtUsd(c.from)} → ${fmtUsd(c.to)}`,
    time: durLong(c.days) + (c.open ? " so far" : ""),
});

/** The growth table drawn as a picture. */
export async function growthToPng(g: GrowthData): Promise<Blob> {
    const S = 2;
    const n = g.heads.length;
    const pad = 24;
    const labW = 200;
    const colW = 233;
    const W = 2 * pad + labW + n * colW;
    const rowH = 96;
    const top = 104;
    const H = top + 2 * rowH + 44;
    const cv = document.createElement("canvas");
    cv.width = W * S;
    cv.height = H * S;
    const c = cv.getContext("2d")!;
    c.scale(S, S);
    c.fillStyle = BG;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = "rgba(255,255,255,0.1)";
    c.lineWidth = 1;
    c.fillStyle = "#f0eee6";
    c.font = "700 20px " + FONT;
    c.textAlign = "left";
    c.fillText("Growth from cycle to cycle", pad, 38);
    c.font = "500 13px " + FONT;
    c.fillStyle = "#8c8a80";
    c.fillText("Growth from…", pad, 84);
    c.textAlign = "right";
    g.heads.forEach((h, j) => c.fillText(h, pad + labW + (j + 1) * colW - 12, 84));
    c.beginPath();
    c.moveTo(pad, top);
    c.lineTo(W - pad, top);
    c.stroke();
    [
        { label: "Bottom → next bottom", cells: g.bottoms },
        { label: "ATH → next ATH", cells: g.aths },
    ].forEach((row, i) => {
        const y = top + i * rowH;
        c.textAlign = "left";
        c.fillStyle = "#f0eee6";
        c.font = "500 16px " + FONT;
        c.fillText(row.label, pad, y + rowH / 2 + 6);
        row.cells.forEach((cell, j) => {
            const x = pad + labW + (j + 1) * colW - 12;
            const p = cellParts(cell);
            c.textAlign = "right";
            c.fillStyle = "#52c98a";
            c.font = "700 19px " + FONT;
            c.fillText(p.pct, x, y + 32);
            c.fillStyle = "#8c8a80";
            c.font = "400 15px " + FONT;
            c.fillText(p.prices, x, y + 57);
            c.fillText(p.time, x, y + 79);
        });
        c.beginPath();
        c.moveTo(pad, y + rowH);
        c.lineTo(W - pad, y + rowH);
        c.stroke();
    });
    c.textAlign = "left";
    c.fillStyle = "#8c8a80";
    c.font = "400 12px " + FONT;
    c.fillText("* the current cycle’s bottom is not final.", pad, H - 16);
    return canvasToBlob(cv);
}

/** The growth table as HTML + tab separated text. */
export function growthToRich(g: GrowthData): { html: string; text: string } {
    const cellText = (cell: GrowthCell) => {
        const p = cellParts(cell);
        return `${p.pct} (${p.prices}, ${p.time})`;
    };
    const rows: string[][] = [
        ["Growth from…", ...g.heads],
        ["Bottom → next bottom", ...g.bottoms.map(cellText)],
        ["ATH → next ATH", ...g.aths.map(cellText)],
    ];
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const html =
        '<table border="1" cellpadding="6" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:13px">' +
        '<caption style="text-align:left;font-weight:bold;padding:4px 0">Growth from cycle to cycle</caption>' +
        rows.map((r, i) => "<tr>" + r.map((c) => (i === 0 ? "<th>" : "<td>") + esc(c) + (i === 0 ? "</th>" : "</td>")).join("") + "</tr>").join("") +
        "</table>";
    return { html, text: "Growth from cycle to cycle\n" + rows.map((r) => r.join("\t")).join("\n") };
}
