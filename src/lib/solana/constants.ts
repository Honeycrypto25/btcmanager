// Mainnet mint addresses used throughout the Solana DCA bot.
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export const SOL_DECIMALS = 9;
export const USDC_DECIMALS = 6;

// Eva (SPL token) — second single-token DCA module, same bot wallet/APIs
// as SOL above. Mint + decimals confirmed via Jupiter's token API.
export const EVA_MINT = "9jxs9w5YRnPfchbW8f8hwhBSTvedSSvntfxvpqbL1jVH";
export const EVA_DECIMALS = 9;

export const JUPITER_API_BASE = "https://api.jup.ag";

/** Jupiter Trigger API rejects orders below roughly this USD value. */
export const MIN_TRIGGER_ORDER_USD = 5;

/** Trigger V2 rejects deposits below ~$10 (input value at the CURRENT price, not at target). */
export const MIN_TRIGGER_V2_ORDER_USD = 10;
/** When a lot's sell slice is below the V2 minimum, top it up (from the lot's own unsold EVA) to this value at the current price — a margin over $10 for price drift. */
export const MIN_TRIGGER_V2_TARGET_USD = 10.3;
/** Slippage allowed when a V2 sell order fires (EVA's pool is thin: ~0.6% impact per $10 + fees). */
export const EVA_V2_SELL_SLIPPAGE_BPS = 600;
/** V2 orders need an expiry; V1 had none. */
export const TRIGGER_V2_ORDER_TTL_DAYS = 180;

// SOL that always stays untouched in the bot wallet while a ladder plan is active, for network fees and account rent
// (LADDER_MIN_SOL_RESERVE overrides). Below it the plan sends an alert.
export const LADDER_SOL_RESERVE = Number(process.env.LADDER_MIN_SOL_RESERVE) > 0 ? Number(process.env.LADDER_MIN_SOL_RESERVE) : 0.2;
// Kept on top of it by the monthly sweep, so the fees paid afterwards do not trigger the alert at once.
export const LADDER_SOL_MARGIN = 0.05;
