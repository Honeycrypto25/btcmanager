import "server-only";
import { Contract, formatUnits, parseUnits } from "ethers";
import { CFG, balances, type WindDownChain } from "./index";
import { loadBotKeypair } from "@/lib/solana/wallet";
import { USDC_MINT } from "@/lib/solana/constants";

/**
 * Step 4: move the stablecoin from the EVM bot wallet to the Solana bot wallet
 * as USDC, through LI.FI. The destination is ALWAYS derived server-side from
 * SOLANA_PRIVATE_KEY — never taken from the client — and the amount received
 * must be close to the amount sent, or nothing is signed.
 */
const SOLANA_CHAIN_ID = 1151111081099710; // LI.FI's id for Solana
const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const ERC20_ABI = [
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)",
];

interface LifiQuote {
    tool: string;
    estimate: {
        toAmount: string;
        toAmountMin: string;
        approvalAddress: string;
        executionDuration?: number;
        feeCosts?: { amountUSD?: string }[];
        gasCosts?: { amountUSD?: string }[];
    };
    transactionRequest: { to: string; data: string; value?: string; gasLimit?: string };
}

export interface BridgePreview {
    chain: WindDownChain;
    amountUsd: number;
    solanaAddress: string;
    tool: string;
    receiveUsdc: number;
    receiveMinUsdc: number;
    feesUsd: number;
    durationSec: number | null;
}

async function solanaAddress(): Promise<string> {
    return (await loadBotKeypair()).publicKey.toBase58();
}

async function fetchQuote(chain: WindDownChain, amountUsd: number, fromAddress: string, toAddress: string): Promise<LifiQuote> {
    const cfg = CFG[chain];
    const fromAmount = parseUnits(amountUsd.toFixed(2), cfg.stableDecimals).toString();
    const qs = new URLSearchParams({
        fromChain: String(cfg.chainId),
        toChain: String(SOLANA_CHAIN_ID),
        fromToken: cfg.stable,
        toToken: USDC_MINT,
        fromAmount,
        fromAddress,
        toAddress,
        slippage: "0.005",
    });
    const headers: Record<string, string> = { Accept: "application/json" };
    if (process.env.LIFI_API_KEY) headers["x-lifi-api-key"] = process.env.LIFI_API_KEY;
    const res = await fetch(`https://li.quest/v1/quote?${qs.toString()}`, { headers, cache: "no-store" });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error(`LI.FI: ${res.status} ${JSON.stringify(body)?.slice(0, 300)}`);
    return body as LifiQuote;
}

function summarize(chain: WindDownChain, amountUsd: number, sol: string, q: LifiQuote): BridgePreview {
    const fees = (q.estimate.feeCosts ?? []).reduce((s, f) => s + Number(f.amountUSD ?? 0), 0);
    const gas = (q.estimate.gasCosts ?? []).reduce((s, f) => s + Number(f.amountUSD ?? 0), 0);
    return {
        chain,
        amountUsd,
        solanaAddress: sol,
        tool: q.tool,
        receiveUsdc: Number(formatUnits(q.estimate.toAmount, 6)),
        receiveMinUsdc: Number(formatUnits(q.estimate.toAmountMin, 6)),
        feesUsd: fees + gas,
        durationSec: q.estimate.executionDuration ?? null,
    };
}

function checkAmount(amountUsd: number) {
    if (!Number.isFinite(amountUsd) || amountUsd < 1) throw new Error("Suma trebuie să fie de cel puțin $1.");
}

export async function previewBridge(chain: WindDownChain, amountUsd: number): Promise<BridgePreview> {
    checkAmount(amountUsd);
    const cfg = CFG[chain];
    const wallet = cfg.wallet();
    const from = await wallet.getAddress();
    const sol = await solanaAddress();
    const q = await fetchQuote(chain, amountUsd, from, sol);
    return summarize(chain, amountUsd, sol, q);
}

export async function executeBridge(chain: WindDownChain, amountUsd: number): Promise<{ log: string[]; txHash: string }> {
    checkAmount(amountUsd);
    const cfg = CFG[chain];
    const wallet = cfg.wallet();
    const from = await wallet.getAddress();
    const sol = await solanaAddress();

    const bal = await balances(cfg, from);
    if (amountUsd > bal.stable + 1e-9) throw new Error(`Ai doar ${bal.stable.toFixed(2)} ${cfg.stableSymbol} în portofel.`);
    if (bal.native < cfg.defaultReserve / 5) throw new Error(`Prea puțin ${cfg.nativeSymbol} pentru taxe. Fă întâi „Alimentare gaz”.`);

    const q = await fetchQuote(chain, amountUsd, from, sol);
    const p = summarize(chain, amountUsd, sol, q);
    if (p.receiveMinUsdc < amountUsd * 0.97) {
        throw new Error(`Cotație prea proastă: primești minim ${p.receiveMinUsdc.toFixed(2)} USDC la ${amountUsd} trimiși. Nu am semnat nimic.`);
    }

    const log: string[] = [];
    const amountRaw = parseUnits(amountUsd.toFixed(2), cfg.stableDecimals);
    const token = new Contract(cfg.stable, ERC20_ABI, wallet);
    const spender = q.estimate.approvalAddress;
    const allowance: bigint = await token.allowance(from, spender);
    if (allowance < amountRaw) {
        // Exact amount, not unlimited: a bridge contract should not keep a standing allowance.
        const tx = await token.approve(spender, amountRaw);
        await tx.wait();
        log.push(`Aprobat ${amountUsd} ${cfg.stableSymbol} pentru bridge. ${cfg.explorerTx}${tx.hash}`);
    }

    const req = q.transactionRequest;
    const txReq = { to: req.to, data: req.data, value: req.value ? BigInt(req.value) : 0n };
    await wallet.estimateGas(txReq); // throws if it would revert: nothing is sent
    const sent = await wallet.sendTransaction(txReq);
    const receipt = await sent.wait();
    if (!receipt || receipt.status !== 1) throw new Error(`Tranzacția de bridge a eșuat on-chain (${sent.hash}).`);
    log.push(`Trimis ${amountUsd} ${cfg.stableSymbol} prin ${p.tool} spre ${sol}. Estimat ${p.receiveUsdc.toFixed(2)} USDC (min ${p.receiveMinUsdc.toFixed(2)}). ${cfg.explorerTx}${sent.hash}`);
    log.push("Ajunge de obicei în câteva minute. Verifică starea cu „Verifică starea bridge-ului”.");
    return { log, txHash: sent.hash };
}

export async function bridgeStatus(chain: WindDownChain, txHash: string): Promise<string> {
    const cfg = CFG[chain];
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error("Hash invalid.");
    const qs = new URLSearchParams({ txHash, fromChain: String(cfg.chainId), toChain: String(SOLANA_CHAIN_ID) });
    const headers: Record<string, string> = { Accept: "application/json" };
    if (process.env.LIFI_API_KEY) headers["x-lifi-api-key"] = process.env.LIFI_API_KEY;
    const res = await fetch(`https://li.quest/v1/status?${qs.toString()}`, { headers, cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { status?: string; substatus?: string; substatusMessage?: string } | null;
    if (!res.ok || !body) throw new Error(`LI.FI status: ${res.status}`);
    return `${body.status ?? "?"}${body.substatus ? ` / ${body.substatus}` : ""}${body.substatusMessage ? ` — ${body.substatusMessage}` : ""}`;
}

/** Swap a few dollars of the stablecoin into native gas coin, so approvals/bridge txs can be paid. */
export async function fundGas(chain: WindDownChain, amountUsd: number): Promise<string[]> {
    if (!Number.isFinite(amountUsd) || amountUsd < 1 || amountUsd > 10) throw new Error("Suma pentru gaz trebuie să fie între $1 și $10.");
    const cfg = CFG[chain];
    const wallet = cfg.wallet();
    const from = await wallet.getAddress();
    const bal = await balances(cfg, from);
    if (bal.stable < amountUsd) throw new Error(`Ai doar ${bal.stable.toFixed(2)} ${cfg.stableSymbol}.`);
    const before = bal.native;
    const res = await cfg.swap(wallet, {
        srcToken: cfg.stable,
        dstToken: NATIVE,
        amountRaw: parseUnits(amountUsd.toFixed(2), cfg.stableDecimals),
        slippageBps: 300,
    });
    const got = Number(formatUnits(res.dstAmountRaw, 18));
    return [`Schimbat ${amountUsd} ${cfg.stableSymbol} → ~${got.toFixed(6)} ${cfg.nativeSymbol} (aveai ${before.toFixed(6)}). ${cfg.explorerTx}${res.txHash}`];
}
