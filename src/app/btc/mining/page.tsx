import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import LastBlocks from "./LastBlocks";
import MiningClient from "./MiningClient";

export default async function MiningPage() {
    await requireSectionAccess("btc");
    const userId = ((await getServerSession(authOptions))?.user as { id?: string } | undefined)?.id;
    const miners = userId ? await db.miningMiner.findMany({ where: { userId }, select: { address: true } }).catch(() => []) : [];
    return (
        <DashboardLayout>
            <MiningClient />
            <LastBlocks addresses={Array.from(new Set(miners.map((m) => m.address)))} />
        </DashboardLayout>
    );
}
