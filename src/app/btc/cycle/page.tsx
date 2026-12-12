import { requireSectionAccess } from "@/lib/permissions";
import { allFinishedCycles, getCycleMarket } from "@/lib/btc-cycle-market";
import CyclePageClient from "./CyclePageClient";

export default async function CyclePage() {
    await requireSectionAccess("btc");
    const market = await getCycleMarket();
    return (
        <CyclePageClient
            finished={allFinishedCycles(market)}
            current={market.current}
            autoClosed={market.autoClosed}
            btcAmount={market.btcAmount}
            asOf={market.asOf}
            notes={market.notes}
        />
    );
}
