import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import PoolLatency from "../PoolLatency";

export default async function PoolLatencyPage() {
    const session = await requireSectionAccess("btc");
    return (
        <DashboardLayout>
            <PoolLatency canEdit={!!(session.user as { isAdmin?: boolean }).isAdmin} />
        </DashboardLayout>
    );
}
