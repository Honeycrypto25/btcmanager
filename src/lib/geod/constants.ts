// GEOD on Solana (the official SPL token from docs.geodnet.com), and the Jupiter Lend position the profit goes into.
export const GEOD_MINT = "7JA5eZdCzztSfQbJvS8aVVxMFfd81Rs9VvwnocV1mKHu";
export const GEOD_SOL_DECIMALS = 9;
export const CBBTC_MINT = "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij";
export const CBBTC_DECIMALS = 8;
/** Jupiter Lend cbBTC/USDC position (vault 11, NFT 1327). The bot can only ADD collateral to it; only its owner can withdraw. */
export const GEOD_LEND_VAULT_ID = 11;
export const GEOD_LEND_POSITION_ID = 1327;
/** Public address that owns that position (read from Jupiter's position data); listed on the loans page. */
export const GEOD_LEND_OWNER = "FbVspEqMRHVVxv4RfdiqWLCqujWxjZzWwcR8JJTJqbAg";
export const GEOD_LEND_URL = `https://jup.ag/lend/borrow/${GEOD_LEND_VAULT_ID}/nfts/${GEOD_LEND_POSITION_ID}`;
/** Profit of finished cycles is converted once it adds up to at least this much. */
export const MIN_PROFIT_CONVERT_USD = 1;
/** The wallet keeps this much SOL for fees and account rent. */
export const MIN_SOL_FOR_FEES = 0.01;
