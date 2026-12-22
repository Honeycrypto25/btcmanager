import { getServerSession } from "next-auth";
import { notFound, redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import MigrateClient from "./MigrateClient";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Admin only: the steps that move the GEOD bot from Polygon to Solana. */
export default async function GeodMigratePage() {
    const session = await getServerSession(authOptions);
    if (!session) redirect("/auth/signin");
    if (!(session.user as { isAdmin?: boolean }).isAdmin) notFound();
    return (
        <DashboardLayout>
            <MigrateClient />
        </DashboardLayout>
    );
}
