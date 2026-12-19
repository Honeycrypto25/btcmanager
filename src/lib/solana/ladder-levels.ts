/**
 * Pure maths for the Solana "ladder" (no server-only imports, so the page can use it for a live preview).
 *
 * Grid: price_k = anchor * (1 - step)^k for k = 1, 2, ... down to the floor.
 * Weights: the highest level has weight 1, the lowest `skew` (exponential in between), so more money
 * goes to the low prices. A fixed budget is split across the levels that are still eligible
 * (not filled in this cycle and clearly below the market), by their weights.
 *
 * Zone mode (optional): instead of one geometric grid the plan has price zones, each with a top, a bottom and a
 * share (%) of the money. Inside a zone the levels are evenly spaced (ratio) from top to bottom, at most one step
 * apart, and the zone's money is split equally between its levels. When a zone's money cannot pay for all of those
 * levels (minimum order), it gets fewer levels, still spread over the whole zone from top to bottom (see layoutZones);
 * that count is decided once, when the plan is created, and stored in the zone (`levels`) so the grid never moves.
 * Zones that have no eligible level left give their share to the others.
 */

export const LADDER_MIN_ORDER_USD = 5; // Jupiter Trigger minimum
export const LADDER_BELOW_MARKET = 0.995; // a level must be at least 0.5% under the market, or the order would fill at once

export interface LadderZone {
    topUsd: number;
    bottomUsd: number;
    percent: number; // share of the plan's money, 0-100
    /** Number of levels chosen when the plan was created (0 = the zone gets none). Missing = as many as the step gives. */
    levels?: number;
    /** Only set by layoutZones, for the preview (what the step alone would give). Never stored. */
    maxLevels?: number;
}

export const LADDER_ZONE_MIN_ORDER_USD = 6; // zone plans keep a margin of $1 over Jupiter's $5 minimum
export const LADDER_MAX_ZONES = 8;
export const LADDER_MAX_ZONE_LEVELS = 60; // total, to keep the number of Jupiter orders reasonable

export interface LadderLevel {
    index: number; // 1 = highest level
    price: number;
    weight: number;
    eligible: boolean;
    amountUsd: number; // 0 when not eligible / dropped
    note: string | null;
    zone: number | null; // 0-based zone (zone mode only), highest zone first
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
    /** When set (and valid), the plan is in zone mode and anchor / floor / skew are ignored. */
    zones?: LadderZone[] | null;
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

/** Coerces a stored JSON value into zones (highest first); null when it is not a usable zone list. */
export function parseZones(raw: unknown): LadderZone[] | null {
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const out: LadderZone[] = [];
    for (const z of raw) {
        const r = z as Record<string, unknown> | null;
        const top = Number(r?.topUsd);
        const bottom = Number(r?.bottomUsd);
        const percent = Number(r?.percent);
        if (!(top > 0) || !(bottom > 0) || !(top > bottom) || !(percent > 0)) return null;
        const lv = Number(r?.levels);
        out.push(Number.isInteger(lv) && lv >= 0 ? { topUsd: top, bottomUsd: bottom, percent, levels: lv } : { topUsd: top, bottomUsd: bottom, percent });
    }
    return out.sort((a, b) => b.topUsd - a.topUsd);
}

/**
 * How many orders a zone has when nothing limits it: one step apart at most. A zone that starts exactly where the zone
 * above it ends (`touching`) does not repeat that price (the other zone already has an order there), so it has one
 * level less than a zone that stands alone, where the top and the bottom both get an order.
 */
export function zoneNaturalLevels(z: LadderZone, stepPercent: number, touching = false): number {
    const f = 1 - stepPercent / 100;
    if (!(f > 0 && f < 1) || !(z.topUsd > z.bottomUsd) || !(z.bottomUsd > 0)) return 0;
    const gaps = Math.ceil(Math.log(z.bottomUsd / z.topUsd) / Math.log(f) - 1e-9);
    return Math.min(400, touching ? gaps : gaps + 1); // 400 is only a runaway guard
}

const sameZoneEdge = (aboveBottom: number, top: number) => Math.abs(aboveBottom - top) <= aboveBottom * 0.001;

/**
 * Decides how many orders each zone gets for a given budget: as many as the step asks for, but never so many that an
 * order would fall under the minimum. A zone that can only pay for k orders gets k orders spread evenly over the
 * whole zone (the bottom is always one of them; the top too, unless the zone above already has an order at that
 * price). A zone that cannot pay for even one gives its share to the others.
 * Returns the zones (highest first) with `levels` set and, for information only, `maxLevels` (what the step alone would give).
 */
export function layoutZones(zones: LadderZone[], stepPercent: number, budgetUsd: number, minOrderUsd: number = LADDER_ZONE_MIN_ORDER_USD): LadderZone[] {
    const sorted = [...zones].sort((a, b) => b.topUsd - a.topUsd).map((z) => ({ topUsd: z.topUsd, bottomUsd: z.bottomUsd, percent: z.percent }));
    const active = new Set(sorted.map((_, i) => i));
    const touching = (i: number) => {
        for (let j = i - 1; j >= 0; j--) if (active.has(j)) return sameZoneEdge(sorted[j].bottomUsd, sorted[i].topUsd);
        return false;
    };
    let counts = sorted.map(() => 0);
    let natural = sorted.map(() => 0);
    for (;;) {
        if (active.size === 0) break;
        let pctSum = 0;
        for (const i of active) pctSum += sorted[i].percent;
        const money = sorted.map((z, i) => (active.has(i) ? (Math.max(0, budgetUsd) * z.percent) / pctSum : 0));
        natural = sorted.map((z, i) => (active.has(i) ? zoneNaturalLevels(z, stepPercent, touching(i)) : zoneNaturalLevels(z, stepPercent, false)));
        counts = sorted.map((_, i) => (active.has(i) ? Math.min(natural[i], Math.floor(money[i] / minOrderUsd + 1e-9)) : 0));
        let weakest = -1;
        for (const i of active) if (counts[i] < 1 && (weakest < 0 || money[i] < money[weakest])) weakest = i;
        if (weakest < 0) break;
        active.delete(weakest);
    }
    return sorted.map((z, i) => ({ ...z, levels: active.has(i) ? counts[i] : 0, maxLevels: natural[i] }));
}

/** Levels per zone: from the top down to the bottom, evenly spaced (same ratio), never more than one step apart. */
export function buildZoneGrid(zones: LadderZone[], stepPercent: number): { index: number; price: number; weight: number; zone: number }[] {
    const f = 1 - stepPercent / 100;
    if (!(f > 0 && f < 1) || zones.length === 0) return [];
    const sorted = [...zones].sort((a, b) => b.topUsd - a.topUsd);
    const out: { index: number; price: number; weight: number; zone: number }[] = [];
    let last = Infinity; // price of the lowest order emitted so far
    sorted.forEach((z, zi) => {
        const touching = Number.isFinite(last) && sameZoneEdge(last, z.topUsd);
        const natural = zoneNaturalLevels(z, stepPercent, touching); // validateZones refuses more than LADDER_MAX_ZONE_LEVELS
        const n = z.levels !== undefined ? Math.min(natural, Math.max(0, Math.floor(z.levels))) : natural;
        if (n < 1) return;
        const prices: number[] = [];
        if (touching) {
            // the top price already belongs to the zone above: n orders below it, the last one on the bottom
            const ratio = Math.pow(z.bottomUsd / z.topUsd, 1 / n);
            for (let j = 1; j <= n; j++) prices.push(round4(j === n ? z.bottomUsd : z.topUsd * Math.pow(ratio, j)));
        } else {
            // standalone zone: top and bottom both get an order (one order only: the bottom)
            const ratio = n > 1 ? Math.pow(z.bottomUsd / z.topUsd, 1 / (n - 1)) : 1;
            for (let j = 0; j < n; j++) prices.push(round4(j === n - 1 ? z.bottomUsd : z.topUsd * Math.pow(ratio, j)));
        }
        prices.forEach((price) => out.push({ index: out.length + 1, price, weight: z.percent / n, zone: zi }));
        last = prices[prices.length - 1];
    });
    return out;
}

/** Human-readable problem with a zone list, or null when it is fine. Used by the form and by the server. */
export function validateZones(zones: LadderZone[], stepPercent: number): string | null {
    if (!Array.isArray(zones) || zones.length === 0) return "Adaugă cel puțin un interval.";
    if (zones.length > LADDER_MAX_ZONES) return `Cel mult ${LADDER_MAX_ZONES} intervale.`;
    for (const [i, z] of zones.entries()) {
        if (!(Number.isFinite(z.topUsd) && Number.isFinite(z.bottomUsd) && Number.isFinite(z.percent))) return `Intervalul ${i + 1}: completează toate câmpurile.`;
        if (!(z.bottomUsd > 0)) return `Intervalul ${i + 1}: prețul de jos trebuie să fie pozitiv.`;
        if (!(z.topUsd > z.bottomUsd)) return `Intervalul ${i + 1}: prețul de sus trebuie să fie mai mare decât cel de jos.`;
        if (!(z.percent > 0 && z.percent <= 100)) return `Intervalul ${i + 1}: procentul trebuie să fie între 0 și 100.`;
    }
    const sorted = [...zones].sort((a, b) => b.topUsd - a.topUsd);
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].topUsd > sorted[i - 1].bottomUsd + 1e-9) return `Intervalele ${usdTxt(sorted[i - 1].topUsd)}–${usdTxt(sorted[i - 1].bottomUsd)} și ${usdTxt(sorted[i].topUsd)}–${usdTxt(sorted[i].bottomUsd)} se suprapun.`;
    }
    const total = zones.reduce((s, z) => s + z.percent, 0);
    if (Math.abs(total - 100) > 0.01) return `Procentele fac ${Math.round(total * 100) / 100}%; trebuie să facă 100%.`;
    if (!(stepPercent >= 2 && stepPercent <= 50)) return "Pasul trebuie să fie între 2% și 50%.";
    if (buildZoneGrid(zones, stepPercent).length > LADDER_MAX_ZONE_LEVELS) return `Prea multe niveluri (peste ${LADDER_MAX_ZONE_LEVELS}). Restrânge intervalele sau folosește un plan cu pas mai mare.`;
    return null;
}

const usdTxt = (n: number) => `$${Math.round(n * 100) / 100}`;

export function computeLadder(inp: LadderInput): LadderLevel[] {
    if (inp.zones && inp.zones.length > 0) return computeZoneLadder(inp, inp.zones);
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
            zone: null,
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

function computeZoneLadder(inp: LadderInput, zones: LadderZone[]): LadderLevel[] {
    const minOrder = inp.minOrderUsd ?? LADDER_ZONE_MIN_ORDER_USD;
    const sorted = [...zones].sort((a, b) => b.topUsd - a.topUsd);
    const grid = buildZoneGrid(sorted, inp.stepPercent);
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
            zone: g.zone,
        };
    });

    const budget = Math.max(0, inp.budgetRemainingUsd);
    let active = levels.filter((l) => l.eligible);
    // A zone's share is split equally between its eligible levels; a zone with none left gives its share to the others.
    // While some order is under the minimum, the zone with the smallest orders loses its shallowest level.
    for (;;) {
        if (active.length === 0) break;
        const perZone = new Map<number, number>();
        for (const l of active) perZone.set(l.zone as number, (perZone.get(l.zone as number) ?? 0) + 1);
        let pctSum = 0;
        for (const zi of perZone.keys()) pctSum += sorted[zi].percent;
        const amountOf = (l: LadderLevel) => (budget * (sorted[l.zone as number].percent / pctSum)) / (perZone.get(l.zone as number) as number);
        let lowest = active[0];
        for (const l of active) if (amountOf(l) < amountOf(lowest)) lowest = l;
        if (floorCents(amountOf(lowest)) >= minOrder) {
            for (const l of active) l.amountUsd = floorCents(amountOf(l));
            break;
        }
        const sameZone = active.filter((l) => l.zone === lowest.zone);
        const shallowest = sameZone.reduce((a, b) => (b.price > a.price ? b : a));
        shallowest.eligible = false;
        shallowest.note = "sub suma minimă";
        active = active.filter((l) => l !== shallowest);
    }
    return levels;
}
