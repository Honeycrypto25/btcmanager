export const runtime = "nodejs";

import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { revalidatePath } from "@/lib/page-cache";
import { isR2Configured } from "@/lib/r2/client";
import { buildMortgageDocumentKey, uploadMortgageDocumentObject } from "@/lib/r2/mortgage";
import { extractPdfText } from "@/lib/mortgage/pdf-text";
import { parseSa302Text } from "@/lib/mortgage/sa302-parse";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB — an SA302 is a few hundred KB

/** POST (multipart: file, person): uploads one SA302 / Tax Year Overview
 * PDF, extracts its figures and creates a MortgageIncomeRecord the user then
 * confirms or corrects. Admin-only — this module is never shared with a
 * viewer. The PDF is kept as a private R2 object when R2 is configured;
 * without R2 only the extracted figures are stored. */
export async function POST(req: NextRequest) {
    const session = await getServerSession(authOptions);
    const userId = (session?.user as any)?.id as string | undefined;
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(session?.user as any)?.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    try {
        const formData = await req.formData();
        const file = formData.get("file");
        const person = ((formData.get("person") as string) || "").trim();
        const keepFile = (formData.get("keepFile") as string) !== "false";

        if (!file || !(file instanceof File)) return NextResponse.json({ error: "Niciun fișier primit." }, { status: 400 });
        if (!person) return NextResponse.json({ error: "Alege persoana (tu sau soția)." }, { status: 400 });
        if (file.type !== "application/pdf") return NextResponse.json({ error: "Doar PDF (SA302 / Tax Year Overview descărcat de pe HMRC)." }, { status: 400 });
        if (file.size > MAX_FILE_SIZE_BYTES) return NextResponse.json({ error: "Fișierul depășește 10MB." }, { status: 400 });

        const buffer = Buffer.from(await file.arrayBuffer());

        let extract;
        try {
            extract = parseSa302Text(await extractPdfText(buffer));
        } catch (err) {
            console.error("SA302 text extraction failed", err);
            extract = null; // scanned / image-only PDF — record still created, figures typed by hand
        }

        const id = randomUUID();
        let objectKey: string | null = null;
        if (keepFile && isR2Configured()) {
            objectKey = buildMortgageDocumentKey(userId, id);
            await uploadMortgageDocumentObject(objectKey, buffer, file.type);
        }

        const record = await db.mortgageIncomeRecord.create({
            data: {
                id,
                userId,
                person,
                taxYear: extract?.taxYear ?? "necunoscut",
                docType: extract?.docType ?? "SA302",
                selfEmploymentProfit: extract?.selfEmploymentProfit ?? null,
                employmentIncome: extract?.employmentIncome ?? null,
                totalIncome: extract?.totalIncome ?? null,
                taxDue: extract?.taxDue ?? null,
                objectKey,
                originalFileName: file.name,
                originalMimeType: file.type,
                fileSize: file.size,
                autoParsed: !!extract,
                confirmed: false,
            },
        });

        revalidatePath("/mortgage");
        return NextResponse.json({
            id: record.id,
            parsed: !!extract && (extract.selfEmploymentProfit !== null || extract.totalIncome !== null),
            storedFile: !!objectKey,
        });
    } catch (err: any) {
        console.error("Mortgage document upload failed", err);
        return NextResponse.json({ error: err.message || "Încărcarea a eșuat." }, { status: 500 });
    }
}
