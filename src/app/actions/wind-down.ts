"use server";

import { getServerSession } from "next-auth";
import { revalidatePath } from "@/lib/page-cache";
import { authOptions } from "@/lib/auth";
import { requireAdmin } from "@/lib/permissions";
import {
    getWindDownPreview,
    windDownDisable,
    windDownCancelOrders,
    windDownSell,
    type WindDownChain,
    type WindDownPreview,
} from "@/lib/wind-down";
import { previewBridge, executeBridge, bridgeStatus, fundGas, type BridgePreview } from "@/lib/wind-down/bridge";

/** Admin-only: these actions move real funds, so even reads (the preview shows balances) require admin. */
async function adminUserId(): Promise<string> {
    await requireAdmin();
    const session = await getServerSession(authOptions);
    const userId = (session?.user as { id?: string } | undefined)?.id;
    if (!userId) throw new Error("Unauthorized");
    return userId;
}

function assertChain(c: string): WindDownChain {
    if (c !== "base" && c !== "bnb") throw new Error("Rețea necunoscută.");
    return c;
}

export async function previewWindDown(chain: string): Promise<WindDownPreview | { error: string }> {
    try {
        const userId = await adminUserId();
        return await getWindDownPreview(assertChain(chain), userId);
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

export async function previewBridgeAction(chain: string, amountUsd: number): Promise<BridgePreview | { error: string }> {
    try {
        await adminUserId();
        return await previewBridge(assertChain(chain), Number(amountUsd));
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

export async function runBridgeAction(chain: string, amountUsd: number): Promise<{ ok: boolean; log: string[]; txHash?: string }> {
    try {
        await adminUserId();
        const r = await executeBridge(assertChain(chain), Number(amountUsd));
        return { ok: true, log: r.log, txHash: r.txHash };
    } catch (e) {
        return { ok: false, log: [e instanceof Error ? e.message : String(e)] };
    }
}

export async function bridgeStatusAction(chain: string, txHash: string): Promise<string> {
    try {
        await adminUserId();
        return await bridgeStatus(assertChain(chain), txHash.trim());
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

export async function fundGasAction(chain: string, amountUsd: number): Promise<{ ok: boolean; log: string[] }> {
    try {
        await adminUserId();
        return { ok: true, log: await fundGas(assertChain(chain), Number(amountUsd)) };
    } catch (e) {
        return { ok: false, log: [e instanceof Error ? e.message : String(e)] };
    }
}

export async function runWindDownStep(
    chain: string,
    step: "disable" | "cancel" | "sell",
    opts?: { includeNative?: boolean; gasReserve?: number }
): Promise<{ ok: boolean; log: string[] }> {
    try {
        const userId = await adminUserId();
        const c = assertChain(chain);
        let log: string[];
        if (step === "disable") log = await windDownDisable(c, userId);
        else if (step === "cancel") log = await windDownCancelOrders(c, userId);
        else log = await windDownSell(c, userId, { includeNative: !!opts?.includeNative, gasReserve: Number(opts?.gasReserve) || 0 });
        revalidatePath(c === "base" ? "/base" : "/bnb");
        return { ok: !log.some((l) => l.includes("EȘUAT")), log };
    } catch (e) {
        return { ok: false, log: [e instanceof Error ? e.message : String(e)] };
    }
}
