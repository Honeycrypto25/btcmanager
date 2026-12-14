import { requireSectionAccess } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import MiningSplit from "../MiningSplit";
import ShareManager from "../ShareManager";

export default async function MiningSplitPage() {
    const session = await requireSectionAccess("btc");
    const isAdmin = !!(session.user as { isAdmin?: boolean }).isAdmin;
    return (
        <DashboardLayout>
            <MiningSplit actions={isAdmin ? <ShareManager /> : undefined} />
        </DashboardLayout>
    );
}
