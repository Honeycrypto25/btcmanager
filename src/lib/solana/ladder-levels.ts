/**
 * Pure maths for the Solana "ladder" (no server-only imports, so the page can use it for a live preview).
 *
 * Grid: price_k = anchor * (1 - step)^k for k = 1, 2, ... down to the floor.
 * Weights: the highest level has weight 1, the lowest `skew` (exponential in between), so more money
 * goes to the low prices. A fixed budget is split across the levels that are still eligible
 * (not filled in this cycle and clearly below the market), by their weights.
 */

export const LADDER_MIN_ORDER_USD = 5; // Jupiter Trigger minimum
export const LADDER_BELOW_MARKET = 0.995; // a level must be at least 0.5% under the market, or the order would fill at once

export interface LadderLevel {
    index: number; // 1 = highest level
    price: number;
    weight: number;
    eligible: boolean;
    amountUsd: number; // 0 when not eligible / dropped
    note: string | null;
}

export interface LadderInput {
    anchor: number;
    floor: number;
    stepPercent: number;
    skew: number;
    budgetRemainingUsd: number;
    priceNow: number;
    doneLevels: Set<number>;
    minOrderUsd?: number;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const floorCents = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

export function buildGrid(anchor: number, floor: number, stepPercent: number, skew: number): { index: number; price: number; weight: number }[] {
    if (!(anchor > 0) || !(floor > 0) || !(stepPercent > 0 && stepPercent < 90) || !(skew >= 1)) return [];
    const factor = 1 - stepPercent / 100;
    const prices: number[] = [];
    for (let k = 1; k <= 200; k++) {
        const p = round4(anchor * Math.pow(factor, k));
        if (p < floor * 0.999) break;
        prices.push(p);
    }
    const n = prices.length;
    return prices.map((price, i) => ({
        index: i + 1,
        price,
        weight: n === 1 ? 1 : Math.pow(skew, i / (n - 1)),
    }));
}

export function computeLadder(inp: LadderInput): LadderLevel[] {
    const minOrder = inp.minOrderUsd ?? LADDER_MIN_ORDER_USD;
    const grid = buildGrid(inp.anchor, inp.floor, inp.stepPercent, inp.skew);
    const levels: LadderLevel[] = grid.map((g) => {
        const done = inp.doneLevels.has(g.index);
        const above = g.price >= inp.priceNow * LADDER_BELOW_MARKET;
        return {
            index: g.index,
            price: g.price,
            weight: g.weight,
            eligible: !done && !above,
            amountUsd: 0,
            note: done ? "executat" : above ? "peste prețul curent" : null,
        };
    });

    let active = levels.filter((l) => l.eligible);
    const budget = Math.max(0, inp.budgetRemainingUsd);
    // Drop the smallest-weight level until every remaining order is at least the minimum.
    for (;;) {
        if (active.length === 0) break;
        const sum = active.reduce((s, l) => s + l.weight, 0);
        let smallest = active[0];
        let anyBelow = false;
        for (const l of active) {
            const amt = floorCents((budget * l.weight) / sum);
            if (amt < minOrder) anyBelow = true;
            if (l.weight < smallest.weight) smallest = l;
        }
        if (!anyBelow) {
            for (const l of active) l.amountUsd = floorCents((budget * l.weight) / sum);
            break;
        }
        smallest.eligible = false;
        smallest.note = "sub suma minimă";
        active = active.filter((l) => l !== smallest);
    }
    return levels;
}
