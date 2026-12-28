/** Solo-mining odds. Every hash is a lottery ticket; a block needs difficulty x 2^32 of them on average. */

/** Bitcoin aims for one block every 10 minutes. */
export const BLOCK_SECONDS = 600;

/** Hashes tried in `seconds` at `ths` TH/s. */
export const tickets = (ths: number, seconds: number) => ths * 1e12 * seconds;

/** Chance of finding at least one block in `seconds`. */
export const chance = (ths: number, seconds: number, difficulty: number) => -Math.expm1(-tickets(ths, seconds) / (difficulty * 4294967296));

export const oneIn = (p: number) => (p > 0 ? `1 in ${Math.round(1 / p).toLocaleString("en-US")}` : "–");

const UNITS: [number, string, string][] = [
    [1e18, "quintillion", "Qi"],
    [1e15, "quadrillion", "Qa"],
    [1e12, "trillion", "T"],
    [1e9, "billion", "B"],
    [1e6, "million", "M"],
    [1e3, "thousand", "K"],
];
/** 7.5e15 -> "7.5 quadrillion", or "7.5Qa" when short. */
export const compact = (n: number, short = false) => {
    const [size, name, letter] = UNITS.find(([u]) => n >= u) ?? [1, "", ""];
    const v = (n / size).toLocaleString("en-US", { maximumFractionDigits: 1 });
    return short ? v + letter : `${v} ${name}`.trim();
};
