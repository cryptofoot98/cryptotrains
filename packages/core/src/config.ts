/**
 * Every tunable number in CryptoTrains lives here.
 * The economy simulator (packages/sim) and the web client both read this file,
 * so changing a value here changes the game and the simulation together.
 */

export const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Mythic'] as const;
export type Rarity = (typeof RARITIES)[number];

export interface RarityConfig {
  /** Probability of rolling this rarity from a Depot crate (sums to 1). */
  mintChance: number;
  /** Fuel = runs per 24h. Fuel regenerates continuously. */
  fuel: number;
  /** Base rating is rolled uniformly in [min, max]. */
  ratingMin: number;
  ratingMax: number;
  /** RAIL cost to repair from 0% to 100% condition (scaled linearly). Tuned to ~20% of gross earnings. */
  repairFull: number;
}

export const RARITY: Record<Rarity, RarityConfig> = {
  Common:    { mintChance: 0.50, fuel: 2, ratingMin: 100, ratingMax: 139, repairFull: 42 },
  Uncommon:  { mintChance: 0.27, fuel: 3, ratingMin: 140, ratingMax: 179, repairFull: 58 },
  Rare:      { mintChance: 0.13, fuel: 4, ratingMin: 180, ratingMax: 219, repairFull: 84 },
  Epic:      { mintChance: 0.06, fuel: 5, ratingMin: 220, ratingMax: 259, repairFull: 120 },
  Legendary: { mintChance: 0.03, fuel: 6, ratingMin: 260, ratingMax: 299, repairFull: 170 },
  Mythic:    { mintChance: 0.01, fuel: 8, ratingMin: 300, ratingMax: 339, repairFull: 245 },
};

/** Locomotive families: cosmetic identity plus a route-terrain affinity bonus. */
export const FAMILIES = ['Steam', 'Diesel', 'Electric', 'Maglev'] as const;
export type Family = (typeof FAMILIES)[number];

export const TERRAINS = ['Plains', 'Mountain', 'Coastal', 'Metro'] as const;
export type Terrain = (typeof TERRAINS)[number];

/** Rating bonus when a family runs on its favoured terrain. */
export const AFFINITY: Record<Family, Terrain> = {
  Steam: 'Mountain',
  Diesel: 'Plains',
  Electric: 'Metro',
  Maglev: 'Coastal',
};
export const AFFINITY_BONUS = 10;

/**
 * Run resolution. Success chance is logistic in (rating - difficulty):
 *   p = 1 / (1 + e^-((R - D) / SCALE))
 * Route difficulty climbs ROUTE_STEP per tier, reward climbs ROUTE_GROWTH per tier.
 * The EV-optimal route for any train is the one where p ~= 1 - ln(GROWTH)/(STEP/SCALE) ~= 82%.
 */
export const RUN = {
  SCALE: 20,
  /** Probability floor/ceiling so nothing is ever certain. */
  P_MIN: 0.03,
  P_MAX: 0.97,
  /**
   * Flat consolation on a failed run, as a fraction of the TIER-1 reward (not the attempted route's).
   * Paying a fraction of the attempted route's reward lets weak trains farm hard routes by failing.
   */
  FAIL_PAYOUT: 0.1,
  /** Condition lost per run (0..1). */
  WEAR_PER_RUN: 0.04,
  /** Below this condition, success chance is scaled down linearly to 0 at condition 0. */
  WEAR_THRESHOLD: 0.5,
};

export const ROUTE_COUNT = 10;
export const ROUTE_BASE_DIFFICULTY = 90;
export const ROUTE_STEP = 25;
export const ROUTE_BASE_REWARD = 10; // RAIL on success, tier 1
export const ROUTE_GROWTH = 1.25;

/** Levelling: each level adds rating; levelling costs XP (runs) and RAIL. */
export const LEVEL = {
  MAX: 10,
  RATING_PER_LEVEL: 4,
  /** XP needed to go from level L to L+1 = XP_BASE * L */
  XP_BASE: 10,
  /** RAIL cost to go from level L to L+1 = COST_BASE * COST_GROWTH^(L-1) */
  COST_BASE: 150,
  COST_GROWTH: 1.45,
};

/**
 * Mileage: every train has a lifetime run cap (fuel * LIFETIME_DAYS).
 * At the cap it retires (stays a tradeable collectible) and can be refurbished
 * for REFURBISH_FRACTION of the current crate price. This bounds lifetime ROI per NFT.
 */
export const MILEAGE = {
  LIFETIME_DAYS: 120,
  REFURBISH_FRACTION: 0.6,
};

/** Depot crate. Priced in USD, charged in RAIL at the oracle/TWAP price. */
export const DEPOT = {
  CRATE_USD: 40,
  /** Where the RAIL paid for a crate goes (sums to 1). */
  SPLIT_BURN: 0.5,
  SPLIT_REWARD_POOL: 0.4,
  SPLIT_TREASURY: 0.1,
};

/** Claim tax: starts at MAX and decays linearly to 0 over DECAY_DAYS since the last claim. */
export const CLAIM_TAX = {
  MAX: 0.3,
  DECAY_DAYS: 15,
  /** Where tax goes (sums to 1). */
  SPLIT_BURN: 0.5,
  SPLIT_REWARD_POOL: 0.5,
};

/** Repairs and upgrades: share burned vs recycled into the reward pool. */
export const SINK_SPLIT = { BURN: 0.5, REWARD_POOL: 0.5 };

/** Token supply and emission. */
export const TOKEN = {
  SYMBOL: 'RAIL',
  MAX_SUPPLY: 1_000_000_000,
  ALLOCATION: {
    playRewards: 0.40,
    ecosystemTreasury: 0.20,
    team: 0.15,
    sale: 0.15,
    liquidity: 0.10,
  },
  /** Monthly emission from the play-rewards allocation decays geometrically. */
  MONTHLY_DECAY: 0.04,
  /**
   * Vesting (days). Releasing a large slice at launch against thin liquidity is the
   * single fastest way to crash the price on day 0; the simulator shows it.
   */
  VESTING: {
    team: { tge: 0, cliffDays: 365, linearDays: 1095 },
    sale: { tge: 0.1, cliffDays: 90, linearDays: 365 },
  },
};

/** Day-one daily emission budget such that the geometric series sums to the play allocation. */
export const PLAY_POOL = TOKEN.MAX_SUPPLY * TOKEN.ALLOCATION.playRewards;
export const MONTH0_EMISSION = PLAY_POOL * TOKEN.MONTHLY_DECAY; // sum of M0 * (1-d)^m = M0 / d
