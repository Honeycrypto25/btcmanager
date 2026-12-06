export const dynamic = "force-dynamic";
// Server actions from this page (run now, add plan) place many orders in a row.
export const maxDuration = 300;

import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getLadderPageData } from "@/app/actions/solana-ladder";
import { LadderClient } from "@/components/solana/LadderClient";

export default async function SolanaLadderPage() {
    await requireSectionAccess("solana");
    const data = await getLadderPageData();
    return (
        <DashboardLayout>
            <LadderClient data={JSON.parse(JSON.stringify(data))} />
        </DashboardLayout>
    );
}
