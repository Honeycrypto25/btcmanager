import { HDKey } from "@scure/bip32";
import { bech32, createBase58check } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";

/**
 * Address derivation from a Ledger account's extended PUBLIC key (view-only: it can never spend funds).
 *   xpub -> legacy P2PKH (1...)        BIP44
 *   ypub -> P2SH-P2WPKH (3...)         BIP49
 *   zpub -> native SegWit P2WPKH (bc1q...) BIP84
 * Taproot (bc1p, BIP86) accounts are not supported.
 */
export type ScriptType = "p2pkh" | "p2sh-p2wpkh" | "p2wpkh";

const base58check = createBase58check(sha256);

const VERSIONS: Record<string, { type: ScriptType; version: number }> = {
    xpub: { type: "p2pkh", version: 0x0488b21e },
    ypub: { type: "p2sh-p2wpkh", version: 0x049d7cb2 },
    zpub: { type: "p2wpkh", version: 0x04b24746 },
};

export function isExtendedPublicKey(input: string): boolean {
    return /^(xpub|ypub|zpub)[1-9A-HJ-NP-Za-km-z]{100,120}$/.test(input.trim());
}

export function describeScriptType(t: ScriptType): string {
    return t === "p2pkh" ? "Legacy (1...)" : t === "p2sh-p2wpkh" ? "SegWit compatibil (3...)" : "Native SegWit (bc1q...)";
}

export interface ParsedXpub {
    type: ScriptType;
    root: HDKey;
}

/** Parses an xpub/ypub/zpub. Throws a readable error for anything else (including private keys). */
export function parseExtendedPublicKey(input: string): ParsedXpub {
    const key = input.trim();
    const prefix = key.slice(0, 4);
    const meta = VERSIONS[prefix];
    if (!meta) throw new Error("Cheia trebuie să înceapă cu xpub, ypub sau zpub (cheie PUBLICĂ). Nu introduce niciodată o cheie privată sau un seed.");
    const root = HDKey.fromExtendedKey(key, { public: meta.version, private: 0 });
    if (root.privateKey) throw new Error("Aceasta nu este o cheie publică.");
    return { type: meta.type, root };
}

function hash160(data: Uint8Array): Uint8Array {
    return ripemd160(sha256(data));
}

function addressFor(type: ScriptType, pubkey: Uint8Array): string {
    const h = hash160(pubkey);
    if (type === "p2wpkh") return bech32.encode("bc", [0, ...bech32.toWords(h)]);
    if (type === "p2pkh") return base58check.encode(new Uint8Array([0x00, ...h]));
    // P2SH-P2WPKH: redeem script = 0x00 0x14 <hash160(pubkey)>
    const redeem = new Uint8Array([0x00, 0x14, ...h]);
    return base58check.encode(new Uint8Array([0x05, ...hash160(redeem)]));
}

/** Address at m/<chain>/<index> below the account key (chain 0 = receive, 1 = change). */
export function deriveAddress(parsed: ParsedXpub, chain: 0 | 1, index: number): string {
    const child = parsed.root.deriveChild(chain).deriveChild(index);
    if (!child.publicKey) throw new Error("Derivare eșuată.");
    return addressFor(parsed.type, child.publicKey);
}
