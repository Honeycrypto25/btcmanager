export const dynamic = "force-dynamic";

import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getGeodBotOverview, getGeodInvestment } from "@/lib/geod/summary";
import { geodPositionInfo } from "@/lib/geod/bot";
import GeodProfitView from "./GeodProfitView";

/** Admin only: the Solana GEOD bot, what its profit turned into (cbBTC) and the Jupiter Lend position holding it. */
export default async function GeodProfitPage() {
    const session = await getServerSession(authOptions);
    if (!session) redirect("/auth/signin");
    const user = session.user as { id?: string; isAdmin?: boolean };
    if (!user.isAdmin || !user.id) notFound();

    const [inv, bot, position] = await Promise.all([getGeodInvestment(user.id), getGeodBotOverview(user.id), geodPositionInfo().catch(() => null)]);

    return (
        <DashboardLayout>
            <GeodProfitView inv={inv} bot={bot} position={position} />
        </DashboardLayout>
    );
}
