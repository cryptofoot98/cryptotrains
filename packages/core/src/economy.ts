import { CLAIM_TAX, DEPOT, MILEAGE, MONTH0_EMISSION, RARITIES, RARITY, RUN, TOKEN } from './config';
import { bestRoute, successChance } from './routes';
import { effectiveRating, type Train } from './train';

/** Claim tax given whole+fractional days since the player's last claim. */
export function claimTaxRate(daysSinceLastClaim: number): number {
  const t = CLAIM_TAX.MAX * (1 - daysSinceLastClaim / CLAIM_TAX.DECAY_DAYS);
  return Math.max(0, Math.min(CLAIM_TAX.MAX, t));
}

export function splitClaim(amount: number, daysSinceLastClaim: number) {
  const tax = amount * claimTaxRate(daysSinceLastClaim);
  return {
    net: amount - tax,
    tax,
    burned: tax * CLAIM_TAX.SPLIT_BURN,
    recycled: tax * CLAIM_TAX.SPLIT_REWARD_POOL,
  };
}

/** Scheduled new emission for a given day index (0-based) from the play-rewards allocation. */
export function scheduledEmission(day: number): number {
  const month = Math.floor(day / 30);
  return (MONTH0_EMISSION * (1 - TOKEN.MONTHLY_DECAY) ** month) / 30;
}

/**
 * The budget factor throttles every reward so total payouts never exceed what the pool can fund.
 *   k = min(1, dailyBudget / expectedDemand)
 * expectedDemand is the RAIL players would earn at k = 1 (measured over the previous day).
 */
export function budgetFactor(dailyBudget: number, expectedDemand: number): number {
  if (expectedDemand <= 0) return 1;
  return Math.min(1, dailyBudget / expectedDemand);
}

export function cratePriceRail(tokenPriceUsd: number): number {
  return DEPOT.CRATE_USD / tokenPriceUsd;
}

export function splitCrate(rail: number) {
  return {
    burned: rail * DEPOT.SPLIT_BURN,
    rewardPool: rail * DEPOT.SPLIT_REWARD_POOL,
    treasury: rail * DEPOT.SPLIT_TREASURY,
  };
}

export function refurbishPriceRail(tokenPriceUsd: number): number {
  return cratePriceRail(tokenPriceUsd) * MILEAGE.REFURBISH_FRACTION;
}

/** Expected RAIL/day for a train playing its EV-optimal route at full condition, k = 1. */
export function dailyEv(t: Train): number {
  const { ev } = bestRoute((r) => effectiveRating(t, r));
  return ev * RARITY[t.rarity].fuel;
}

export interface RarityEconomics {
  rarity: string;
  mintChance: number;
  fuel: number;
  midRating: number;
  bestRouteTier: number;
  winChance: number;
  evPerRun: number;
  evPerDay: number;
  /** Rough daily repair spend at this wear rate. */
  repairPerDay: number;
  netPerDay: number;
  lifetimeNet: number;
}

/** Per-rarity earnings table at level 1, mid-band rating, k = 1. */
export function rarityTable(): RarityEconomics[] {
  return RARITIES.map((rarity) => {
    const cfg = RARITY[rarity];
    const midRating = Math.round((cfg.ratingMin + cfg.ratingMax) / 2);
    const { route, ev } = bestRoute(() => midRating);
    const evPerDay = ev * cfg.fuel;
    const repairPerDay = cfg.repairFull * RUN.WEAR_PER_RUN * cfg.fuel;
    const netPerDay = evPerDay - repairPerDay;
    return {
      rarity,
      mintChance: cfg.mintChance,
      fuel: cfg.fuel,
      midRating,
      bestRouteTier: route.tier,
      winChance: successChance(midRating, route),
      evPerRun: ev,
      evPerDay,
      repairPerDay,
      netPerDay,
      lifetimeNet: netPerDay * MILEAGE.LIFETIME_DAYS,
    };
  });
}

/** Expected net RAIL/day from one freshly opened crate (averaged over rarity odds). */
export function crateExpectedNetPerDay(): number {
  return rarityTable().reduce((s, r) => s + r.mintChance * r.netPerDay, 0);
}
