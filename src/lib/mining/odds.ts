/** Solo-mining odds. Every hash is a lottery ticket; a block needs difficulty x 2^32 of them on average. */

/** Bitcoin aims for one block every 10 minutes. */
export const BLOCK_SECONDS = 600;

/** Hashes tried in `seconds` at `ths` TH/s. */
export const tickets = (ths: number, seconds: number) => ths * 1e12 * seconds;

/** Chance of finding at least one block in `seconds`. */
export const chance = (ths: number, seconds: number, difficulty: number) => -Math.expm1(-tickets(ths, seconds) / (difficulty * 4294967296));

export const oneIn = (p: number) => (p > 0 ? `1 in ${Math.round(1 / p).toLocaleString("en-US")}` : "–");
