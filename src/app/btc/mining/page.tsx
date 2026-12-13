import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import MiningClient from "./MiningClient";

export default async function MiningPage() {
    await requireSectionAccess("btc");
    return (
        <DashboardLayout>
            <MiningClient />
        </DashboardLayout>
    );
}
