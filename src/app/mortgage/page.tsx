export const dynamic = "force-dynamic";

import React from "react";
import { requireAdminPage } from "@/lib/permissions";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { listMortgageRecords, getMortgageSettings } from "@/app/actions/mortgage";
import { isR2Configured } from "@/lib/r2/client";
import { MortgageClient } from "@/components/mortgage/MortgageClient";

/** Admin-only (never in SECTION_KEYS): SA302s are full income records, so no
 * viewer can be granted this page — not even by mistake from /admin. */
export default async function MortgagePage() {
    await requireAdminPage();
    const [records, settings] = await Promise.all([listMortgageRecords(), getMortgageSettings()]);
    return (
        <DashboardLayout>
            <MortgageClient initialRecords={records} initialSettings={settings} r2Configured={isR2Configured()} />
        </DashboardLayout>
    );
}
