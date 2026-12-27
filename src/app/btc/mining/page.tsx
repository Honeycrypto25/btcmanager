import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import MiningClient from "./MiningClient";
import OnlineMiners from "./OnlineMiners";

export default async function MiningPage() {
    await requireSectionAccess("btc");
    return (
        <DashboardLayout>
            <OnlineMiners />
            <MiningClient />
        </DashboardLayout>
    );
}
