import "server-only";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { getRpcUrl } from "@/lib/solana/wallet";

/** The GEOD bot's OWN Solana wallet (SOLANA_GEOD_PRIVATE_KEY, base58) — separate from the other bots, so their USDC never mixes. */
export async function loadGeodKeypair(): Promise<Keypair> {
    const raw = process.env.SOLANA_GEOD_PRIVATE_KEY;
    if (!raw) throw new Error("SOLANA_GEOD_PRIVATE_KEY nu este setat în Vercel (sau nu s-a făcut deploy după ce l-ai adăugat).");
    try {
        return await Keypair.fromSecretKey(bs58.decode(raw.trim()));
    } catch {
        throw new Error("SOLANA_GEOD_PRIVATE_KEY nu este o cheie privată Solana validă în format base58.");
    }
}

export async function geodWalletAddress(): Promise<string> {
    return (await loadGeodKeypair()).publicKey.toBase58();
}

export async function getSolBalance(address: string): Promise<number> {
    const connection = new Connection(getRpcUrl(), "confirmed");
    return Number(await connection.getBalance(new PublicKey(address))) / 1e9;
}
