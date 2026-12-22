import "server-only";
import { Contract, formatUnits, parseUnits, zeroPadValue, ZeroHash } from "ethers";
import { Connection, PublicKey } from "@solana/web3.js";
import { db } from "@/lib/db";
import type { PolygonTokenSettings } from "@prisma/client";
import { getNativeBalance, getTokenBalance, getUsdcBalance as getPolygonUsdc, loadBotWallet, loadConnectedBotWallet } from "@/lib/polygon/wallet";
import { cancelLimitOrder, getOrderByHash } from "@/lib/polygon/oneinch";
import { reconcilePolygonOrdersForSettings } from "@/lib/polygon/reverse-dca";
import { USDC_ADDRESS, USDC_DECIMALS } from "@/lib/polygon/constants";
import { getRpcUrl, getSplTokenBalance, getUsdcBalance as getSolanaUsdc } from "@/lib/solana/wallet";
import { USDC_MINT } from "@/lib/solana/constants";
import { getAssociatedTokenAddress } from "@/lib/solana/spl";
import { GEOD_MINT, MIN_SOL_FOR_FEES } from "./constants";
import { geodWalletAddress, getSolBalance } from "./wallet";
import { placeBuybackOrder } from "./bot";

/**
 * Moves the GEOD bot from Polygon to Solana, in steps the owner clicks one by one (each is safe to repeat):
 *   1. pause the Polygon bot            2. cancel its 1inch buy-back orders (USDC stays in the Polygon wallet)
 *   3. send that USDC to Solana (Circle CCTP with its Forwarding Service, which also mints it on Solana)
 *   4. confirm it arrived               5. place the same buy-back orders on Solana (same prices, same GEOD amounts)
 * Only lots that still wait for their buy-back move; MYST is never touched.
 */

const TOKEN_MESSENGER_V2 = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d"; // Polygon PoS (developers.circle.com)
const POLYGON_DOMAIN = 7;
const SOLANA_DOMAIN = 5;
const IRIS = "https://iris-api.circle.com/v2";
const BATCH = 6; // orders handled per click, to stay well inside the function time limit
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function getGeodSettings(userId: string): Promise<PolygonTokenSettings> {
    const s = await db.polygonTokenSettings.findFirst({ where: { userId, tokenSymbol: "GEOD" } });
    if (!s) throw new Error("Nu există botul GEOD.");
    return s;
}

async function transferState(userId: string) {
    return db.geodMigration.findUnique({ where: { userId } });
}

const pendingPolygonLots = (settingsId: string) => db.polygonTokenLot.findMany({ where: { settingsId, chain: "polygon", status: "PENDING_BUYBACK_ORDER" } });

/** Fee Circle asks to mint on Solana (USDC units) and whether the wallet's USDC account has to be created there. */
async function transferFee(recipient: string): Promise<{ fee: bigint; needsAccount: boolean; ata: PublicKey }> {
    const ata = await getAssociatedTokenAddress(new PublicKey(USDC_MINT), new PublicKey(recipient));
    const connection = new Connection(getRpcUrl(), "confirmed");
    const needsAccount = (await connection.getAccountInfo(ata)) === null;
    const res = await fetch(`${IRIS}/burn/USDC/fees/${POLYGON_DOMAIN}/${SOLANA_DOMAIN}?forward=true${needsAccount ? "&includeRecipientSetup=true" : ""}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Circle (fees) a răspuns ${res.status}.`);
    const tiers = (await res.json()) as { finalityThreshold: number; minimumFee: number; forwardFee: { med: number; high: number } }[];
    const fast = tiers.find((t) => t.finalityThreshold === 1000);
    if (!fast) throw new Error("Circle nu a returnat comisionul pentru transfer.");
    if (fast.minimumFee > 0) throw new Error(`Circle cere acum un comision procentual (${fast.minimumFee} bps) — opresc transferul ca să-l verificăm.`);
    const fee = BigInt(fast.forwardFee.high);
    if (fee > 2_000_000n) throw new Error(`Comisionul de transfer e neobișnuit de mare ($${Number(fee) / 1e6}) — opresc.`);
    return { fee, needsAccount, ata };
}

export interface MigrationStatus {
    chain: string;
    botEnabled: boolean;
    openPolygon: number;
    pendingPolygon: number;
    pendingPolygonUsdc: number;
    pendingSolana: number;
    openSolana: number;
    polygon: { usdc: number; pol: number; geod: number; otherReserved: number } | { error: string };
    solana: { address: string; sol: number; usdc: number; geod: number } | { error: string };
    feeUsdc: number | null;
    transfer: { burnTxHash: string | null; amountUsdc: number | null; forwardTxHash: string | null; arrived: boolean } | null;
}

export async function getMigrationStatus(userId: string): Promise<MigrationStatus> {
    const s = await getGeodSettings(userId);
    const lots = await db.polygonTokenLot.findMany({ where: { settingsId: s.id, status: { in: ["OPEN", "PENDING_BUYBACK_ORDER"] } } });
    const onPolygon = lots.filter((l) => l.chain === "polygon");
    const pending = onPolygon.filter((l) => l.status === "PENDING_BUYBACK_ORDER");
    const t = await transferState(userId);

    let polygon: MigrationStatus["polygon"];
    try {
        const address = await loadBotWallet().getAddress();
        const [usdc, pol, geod, others] = await Promise.all([
            getPolygonUsdc(address),
            getNativeBalance(address),
            getTokenBalance(s.tokenAddress, s.tokenDecimals, address),
            db.polygonTokenLot.findMany({ where: { userId, chain: "polygon", status: { in: ["OPEN", "PENDING_BUYBACK_ORDER"] }, settingsId: { not: s.id } } }),
        ]);
        polygon = { usdc, pol, geod, otherReserved: others.reduce((a, l) => a + Number(l.usdcToBuyback), 0) };
    } catch (e) {
        polygon = { error: e instanceof Error ? e.message : String(e) };
    }

    let solana: MigrationStatus["solana"];
    let feeUsdc: number | null = null;
    try {
        const address = await geodWalletAddress();
        const [sol, usdc, geod] = await Promise.all([getSolBalance(address), getSolanaUsdc(address), getSplTokenBalance(address, GEOD_MINT)]);
        solana = { address, sol, usdc, geod };
        feeUsdc = await transferFee(address).then((f) => Number(f.fee) / 1e6).catch(() => null);
    } catch (e) {
        solana = { error: e instanceof Error ? e.message : String(e) };
    }

    return {
        chain: s.chain,
        botEnabled: s.enabled,
        openPolygon: onPolygon.filter((l) => l.status === "OPEN").length,
        pendingPolygon: pending.length,
        pendingPolygonUsdc: pending.reduce((a, l) => a + Number(l.usdcToBuyback), 0),
        pendingSolana: lots.filter((l) => l.chain === "solana" && l.status === "PENDING_BUYBACK_ORDER").length,
        openSolana: lots.filter((l) => l.chain === "solana" && l.status === "OPEN").length,
        polygon,
        solana,
        feeUsdc,
        transfer: t ? { burnTxHash: t.burnTxHash, amountUsdc: t.amountUsdc ? Number(t.amountUsdc) : null, forwardTxHash: t.forwardTxHash, arrived: !!t.arrivedAt } : null,
    };
}

/** Step 1. Needs the Solana wallet to be ready, so the bot is not paused with nowhere to go. */
export async function pauseGeodBot(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    if (s.chain !== "polygon") return "Botul este deja oprit pe Polygon.";
    const address = await geodWalletAddress();
    if ((await getSolBalance(address)) < MIN_SOL_FOR_FEES) throw new Error(`Pune cel puțin ${MIN_SOL_FOR_FEES} SOL în wallet-ul ${address} înainte de mutare.`);
    await db.polygonTokenSettings.update({ where: { id: s.id }, data: { chain: "migrating" } });
    return "Botul GEOD de pe Polygon este oprit.";
}

/** Undo step 1 — only while no USDC has left Polygon. The bot then recreates its Polygon orders on its next run. */
export async function resumeGeodBot(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    if (s.chain !== "migrating") return "Botul nu este în mutare.";
    if ((await transferState(userId))?.burnTxHash) throw new Error("USDC-ul a plecat deja spre Solana — mutarea se continuă, nu se anulează.");
    await db.polygonTokenSettings.update({ where: { id: s.id }, data: { chain: "polygon" } });
    return "Botul GEOD lucrează din nou pe Polygon (ordinele anulate se refac la următoarea rulare).";
}

/** Step 2, a few orders at a time. Orders that filled in the meantime are settled, not cancelled. */
export async function cancelPolygonOrders(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    if (s.chain !== "migrating") throw new Error("Întâi oprește botul (pasul 1).");
    await reconcilePolygonOrdersForSettings(s.id);
    const open = await db.polygonTokenLot.findMany({ where: { settingsId: s.id, chain: "polygon", status: "OPEN" }, orderBy: { soldAt: "asc" }, take: BATCH });
    if (open.length === 0) return "Nu mai sunt ordine deschise pe Polygon.";
    const wallet = loadConnectedBotWallet();
    let cancelled = 0;
    const errors: string[] = [];
    for (const lot of open) {
        const hash = lot.oneInchOrderHash;
        if (!hash) {
            await db.polygonTokenLot.update({ where: { id: lot.id }, data: { status: "PENDING_BUYBACK_ORDER" } });
            continue;
        }
        const order = await getOrderByHash(hash);
        if (order && BigInt(order.remainingMakerAmount) === 0n) continue; // filled: the reconcile above settles it next click
        // Claim first: a reconcile running at the same moment must not read our cancel as an expired order.
        const claim = await db.polygonTokenLot.updateMany({ where: { id: lot.id, status: "OPEN", oneInchOrderHash: hash }, data: { status: "PENDING_BUYBACK_ORDER" } });
        if (claim.count !== 1) continue;
        try {
            await cancelLimitOrder(wallet, hash);
            await db.polygonTokenLot.update({ where: { id: lot.id }, data: { oneInchOrderHash: null, notes: `Mutare pe Solana: ordin 1inch ${hash.slice(0, 10)}… anulat.` } });
            cancelled++;
        } catch (e) {
            await db.polygonTokenLot.update({ where: { id: lot.id }, data: { status: "OPEN" } });
            errors.push(e instanceof Error ? e.message : String(e));
            break;
        }
    }
    const left = await db.polygonTokenLot.count({ where: { settingsId: s.id, chain: "polygon", status: "OPEN" } });
    if (errors.length) throw new Error(`Anulate ${cancelled}, apoi: ${errors[0].slice(0, 200)}`);
    return `Anulate ${cancelled} ordine. Mai sunt ${left}.`;
}

/** Step 3: exactly the USDC of the lots that wait, sent once. */
export async function sendUsdcToSolana(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    if (s.chain !== "migrating") throw new Error("Întâi oprește botul (pasul 1).");
    if (await db.polygonTokenLot.count({ where: { settingsId: s.id, chain: "polygon", status: "OPEN" } })) throw new Error("Mai sunt ordine deschise pe Polygon (pasul 2).");
    const lots = await pendingPolygonLots(s.id);
    const amount = lots.reduce((a, l) => a + parseUnits(Number(l.usdcToBuyback).toFixed(USDC_DECIMALS), USDC_DECIMALS), 0n);
    if (amount <= 0n) throw new Error("Nu e nimic de mutat.");

    const recipient = await geodWalletAddress();
    const { fee, needsAccount, ata } = await transferFee(recipient);
    const total = amount + fee;
    const wallet = loadConnectedBotWallet();
    const address = await wallet.getAddress();
    const balance = parseUnits((await getPolygonUsdc(address)).toFixed(USDC_DECIMALS), USDC_DECIMALS);
    const others = await db.polygonTokenLot.findMany({ where: { userId, chain: "polygon", status: { in: ["OPEN", "PENDING_BUYBACK_ORDER"] }, settingsId: { not: s.id } } });
    const othersPending = others.filter((l) => l.status === "PENDING_BUYBACK_ORDER").reduce((a, l) => a + parseUnits(Number(l.usdcToBuyback).toFixed(USDC_DECIMALS), USDC_DECIMALS), 0n);
    if (balance - othersPending < total) throw new Error(`USDC insuficient pe Polygon: ${formatUnits(balance, 6)} disponibil, ${formatUnits(total, 6)} necesar (inclusiv comisionul).`);

    // One transfer only: the row is claimed before anything is sent.
    await db.geodMigration.upsert({ where: { userId }, create: { userId }, update: {} });
    const claim = await db.geodMigration.updateMany({ where: { userId, burnTxHash: null }, data: { burnTxHash: "sending", amountUsdc: formatUnits(amount, 6) } });
    if (claim.count !== 1) throw new Error("Transferul a fost deja pornit.");

    let hash: string;
    let tx;
    try {
        const usdc = new Contract(USDC_ADDRESS, ["function approve(address spender, uint256 amount) returns (bool)"], wallet);
        const approval = await usdc.approve(TOKEN_MESSENGER_V2, total);
        await approval.wait();
        // Circle's forwarding request ("cctp-forward", version 0); the longer form also asks it to create the USDC account.
        const head = Buffer.alloc(24);
        head.write("cctp-forward", "utf-8");
        const rest = Buffer.alloc(8);
        rest.writeUInt32BE(needsAccount ? 33 : 0, 4);
        const hook = "0x" + Buffer.concat(needsAccount ? [head, rest, Buffer.from([1]), Buffer.from(new PublicKey(recipient).toBytes())] : [head, rest]).toString("hex");
        const messenger = new Contract(
            TOKEN_MESSENGER_V2,
            ["function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)"],
            wallet,
        );
        const mintRecipient = zeroPadValue("0x" + Buffer.from(ata.toBytes()).toString("hex"), 32);
        tx = await messenger.depositForBurnWithHook(total, SOLANA_DOMAIN, mintRecipient, USDC_ADDRESS, ZeroHash, fee, 1000, hook);
        hash = tx.hash as string;
    } catch (e) {
        await db.geodMigration.update({ where: { userId }, data: { burnTxHash: null, amountUsdc: null } });
        throw e;
    }
    await db.geodMigration.update({ where: { userId }, data: { burnTxHash: hash, burnedAt: new Date() } });
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) {
        await db.geodMigration.update({ where: { userId }, data: { burnTxHash: null, amountUsdc: null, burnedAt: null } });
        throw new Error(`Transferul a eșuat on-chain (${hash}). USDC-ul a rămas pe Polygon.`);
    }
    return `Trimis ${formatUnits(amount, 6)} USDC (comision ${formatUnits(fee, 6)}). Sosește pe Solana în câteva minute.`;
}

/** Step 4: once Circle has minted on Solana and the money is there, the waiting lots now belong to Solana. */
export async function confirmArrival(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    const t = await transferState(userId);
    if (!t?.burnTxHash || t.burnTxHash === "sending") throw new Error("Transferul nu a fost trimis încă (pasul 3).");
    if (t.arrivedAt) return "Sosirea este deja confirmată.";
    const res = await fetch(`${IRIS}/messages/${POLYGON_DOMAIN}?transactionHash=${t.burnTxHash}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) return "Circle încă procesează transferul. Reîncearcă peste un minut.";
    const j = (await res.json()) as { messages?: { forwardTxHash?: string }[] };
    const forwardTxHash = j.messages?.[0]?.forwardTxHash;
    if (!forwardTxHash) return "Circle încă nu a emis USDC pe Solana. Reîncearcă peste un minut.";
    const have = await getSolanaUsdc(await geodWalletAddress());
    if (have + 0.000001 < Number(t.amountUsdc)) return `Tranzacția de pe Solana există, dar soldul arată $${have.toFixed(2)} din $${Number(t.amountUsdc).toFixed(2)}. Reîncearcă peste un minut.`;
    await db.$transaction([
        db.polygonTokenLot.updateMany({ where: { settingsId: s.id, chain: "polygon", status: "PENDING_BUYBACK_ORDER" }, data: { chain: "solana", migratedAt: new Date(), oneInchOrderHash: null } }),
        db.geodMigration.update({ where: { userId }, data: { forwardTxHash, arrivedAt: new Date() } }),
    ]);
    return "USDC a ajuns pe Solana. Loturile sunt acum pe Solana.";
}

/** Step 5, a few orders at a time; when none is left the bot starts working on Solana. */
export async function placeSolanaOrders(userId: string): Promise<string> {
    const s = await getGeodSettings(userId);
    if (!(await transferState(userId))?.arrivedAt) throw new Error("Întâi confirmă sosirea USDC (pasul 4).");
    const lots = await db.polygonTokenLot.findMany({ where: { settingsId: s.id, chain: "solana", status: "PENDING_BUYBACK_ORDER", solanaOrderKey: null }, orderBy: { soldAt: "asc" }, take: BATCH });
    let placed = 0;
    for (const lot of lots) {
        if (await placeBuybackOrder(s, lot)) placed++;
        else break;
        await sleep(1100);
    }
    const left = await db.polygonTokenLot.count({ where: { settingsId: s.id, chain: "solana", status: "PENDING_BUYBACK_ORDER" } });
    if (left === 0) {
        await db.polygonTokenSettings.update({ where: { id: s.id }, data: { chain: "solana", lastRunError: null } });
        return `Plasate ${placed} ordine. Mutarea e gata: botul GEOD lucrează acum pe Solana.`;
    }
    if (placed === 0) {
        const failed = await db.polygonTokenLot.findFirst({ where: { settingsId: s.id, chain: "solana", status: "PENDING_BUYBACK_ORDER" }, select: { notes: true, solanaOrderKey: true } });
        throw new Error(failed?.solanaOrderKey?.startsWith("placing:") ? "Un ordin a rămas în curs de plasare; verifică în Jupiter înainte de a reîncerca." : (failed?.notes ?? "Ordinul nu a putut fi plasat."));
    }
    return `Plasate ${placed} ordine. Mai sunt ${left}.`;
}
