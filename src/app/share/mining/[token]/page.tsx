import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { TOKEN_RE, cookieName, verifyAccess } from "@/lib/mining/share";
import ShareShell from "./ShareShell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
    title: "Mining split",
    robots: { index: false, follow: false, nocache: true },
    referrer: "no-referrer",
};

/** Public page of a share link: asks for the password, then shows the Mining split read-only. */
export default async function ShareMiningPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    if (!TOKEN_RE.test(token)) notFound();
    const share = await db.miningShare.findUnique({ where: { token }, select: { id: true, passwordHash: true } });
    if (!share) notFound();
    const jar = await cookies();
    return <ShareShell token={token} unlocked={verifyAccess(share, jar.get(cookieName(share.id))?.value)} />;
}
