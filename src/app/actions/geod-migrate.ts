"use server";

import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { requireAdmin } from "@/lib/permissions";
import { revalidatePath } from "@/lib/page-cache";
import { cancelPolygonOrders, confirmArrival, getMigrationStatus, pauseGeodBot, placeSolanaOrders, resumeGeodBot, sendUsdcToSolana, type MigrationStatus } from "@/lib/geod/migrate";

async function adminId(): Promise<string> {
    await requireAdmin();
    const session = await getServerSession(authOptions);
    const id = (session?.user as { id?: string } | undefined)?.id;
    if (!id) throw new Error("Unauthorized");
    return id;
}

export async function geodMigrationStatusAction(): Promise<MigrationStatus> {
    return getMigrationStatus(await adminId());
}

export type GeodStep = "pause" | "resume" | "cancel" | "send" | "confirm" | "place";

const STEPS: Record<GeodStep, (userId: string) => Promise<string>> = {
    pause: pauseGeodBot,
    resume: resumeGeodBot,
    cancel: cancelPolygonOrders,
    send: sendUsdcToSolana,
    confirm: confirmArrival,
    place: placeSolanaOrders,
};

/** Errors are returned, not thrown: production builds hide thrown messages from the browser. */
export async function geodMigrationStepAction(step: GeodStep): Promise<{ ok: boolean; message: string }> {
    const userId = await adminId();
    try {
        const run = STEPS[step];
        if (!run) throw new Error("Pas necunoscut.");
        return { ok: true, message: await run(userId) };
    } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
    } finally {
        revalidatePath("/polygon", "layout");
    }
}
