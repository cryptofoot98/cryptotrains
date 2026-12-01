/**
 * Day-by-day economy simulation.
 *
 * Players and trains are tracked as cohorts (by rarity and mint day) and earn their
 * expected value each day, so runs are fast and deterministic. Randomness only enters
 * through player inflow noise (seeded).
 *
 * Market: a constant-product AMM (RAIL/USD). Buy pressure comes from new players buying
 * crates and refurbishing; sell pressure from claimed rewards and vesting unlocks.
 */
import {
  CLAIM_TAX, DEPOT, MILEAGE, RARITIES, RARITY, SINK_SPLIT, TOKEN,
  budgetFactor, claimTaxRate, mulberry32, rarityTable, scheduledEmission, type Rarity,
} from '@cryptotrains/core';

export interface Scenario {
  name: string;
  days: number;
  seed: number;
  /** 'legacy' = rewards pegged to USD, no budget cap, no mileage cap, crate revenue to treasury. */
  model: 'legacy' | 'cryptotrains';
  initialPriceUsd: number;
  initialLiquidityRail: number;
  /** Players arriving per day at peak organic interest before ROI elasticity. */
  peakInflow: number;
  inflowPeakDay: number;
  /** Long-run inflow of players who stay for the game itself, as a share of peakInflow. */
  inflowFloor: number;
  /** Attractiveness = (targetPayback / payback)^elasticity. */
  targetPaybackDays: number;
  elasticity: number;
  cratesPerPlayer: number;
  baseChurn: number;
  /** Share of claimed RAIL sold immediately. */
  sellFraction: number;
  claimEveryDays: number;
  /** Share of earnings voluntarily spent on levelling (sink). */
  upgradeSpend: number;
  /** Share of vesting unlocks (team/sale) that hit the market. */
  unlockSellFraction: number;
  /** Legacy only: USD paid per day per average crate at any token price. */
  legacyUsdPerCrateDay?: number;
}

export interface DayStat {
  day: number;
  price: number;
  players: number;
  activeTrains: number;
  k: number;
  emitted: number;
  burned: number;
  circulating: number;
  rewardPool: number;
  paybackDays: number;
  newPlayers: number;
  sellUsd: number;
  buyUsd: number;
}

class Amm {
  constructor(public rail: number, public usd: number) {}
  get price() { return this.usd / this.rail; }
  /** Spend usd, receive rail. */
  buyRail(usdIn: number) {
    const k = this.rail * this.usd;
    const inFee = usdIn * 0.997;
    const out = this.rail - k / (this.usd + inFee);
    this.usd += usdIn; this.rail -= out;
    return out;
  }
  /** Buy an exact amount of rail; returns usd spent. */
  buyExactRail(railOut: number) {
    railOut = Math.min(railOut, this.rail * 0.99);
    const k = this.rail * this.usd;
    const usdIn = (k / (this.rail - railOut) - this.usd) / 0.997;
    this.usd += usdIn; this.rail -= railOut;
    return usdIn;
  }
  sellRail(railIn: number) {
    const k = this.rail * this.usd;
    const out = this.usd - k / (this.rail + railIn * 0.997);
    this.rail += railIn; this.usd -= out;
    return out;
  }
}

interface Cohort { rarity: Rarity; mintDay: number; count: number }

export function simulate(s: Scenario): DayStat[] {
  const rng = mulberry32(s.seed);
  const table = rarityTable();
  const evDay = Object.fromEntries(table.map((r) => [r.rarity, r.evPerDay])) as Record<Rarity, number>;
  const repairDay = Object.fromEntries(table.map((r) => [r.rarity, r.repairPerDay])) as Record<Rarity, number>;
  const crateEvDay = table.reduce((a, r) => a + r.mintChance * r.evPerDay, 0);
  const crateRepairDay = table.reduce((a, r) => a + r.mintChance * r.repairPerDay, 0);

  const amm = new Amm(s.initialLiquidityRail, s.initialLiquidityRail * s.initialPriceUsd);
  const playAlloc = TOKEN.MAX_SUPPLY * TOKEN.ALLOCATION.playRewards;
  let playRemaining = playAlloc; // unemitted
  let rewardPool = 0; // recycled RAIL available on top of schedule
  let burnedTotal = 0;
  let emittedTotal = 0;
  let unclaimed = 0; // earned, not yet claimed (aggregate)
  let players = 0;
  let cohorts: Cohort[] = [];
  let circulatingFromUnlocks = 0;
  const stats: DayStat[] = [];

  const unlockOnDay = (d: number) => {
    let u = 0;
    for (const key of ['team', 'sale'] as const) {
      const total = TOKEN.MAX_SUPPLY * TOKEN.ALLOCATION[key];
      const v = TOKEN.VESTING[key];
      if (d === 0) u += total * v.tge;
      if (d >= v.cliffDays && d < v.cliffDays + v.linearDays) u += (total * (1 - v.tge)) / v.linearDays;
    }
    return u;
  };

  for (let day = 0; day < s.days; day++) {
    let burnedToday = 0;
    let buyUsd = 0;
    let sellUsd = 0;

    // ---- 1. Retire trains that hit their mileage cap (cryptotrains only) ----
    let retiredCrates = 0;
    if (s.model === 'cryptotrains') {
      const keep: Cohort[] = [];
      for (const c of cohorts) {
        if (day - c.mintDay >= MILEAGE.LIFETIME_DAYS) retiredCrates += c.count;
        else keep.push(c);
      }
      cohorts = keep;
    }
    const activeTrains = cohorts.reduce((a, c) => a + c.count, 0);

    // ---- 2. Rewards ----
    const demandAtK1 = cohorts.reduce((a, c) => a + c.count * evDay[c.rarity], 0);
    let k = 1;
    let earned: number;
    if (s.model === 'legacy') {
      // Rewards pegged to USD: the protocol pays more RAIL as the price falls.
      const usdPerCrate = s.legacyUsdPerCrateDay ?? 0.6;
      earned = Math.min(playRemaining, (activeTrains * usdPerCrate) / amm.price);
      playRemaining -= earned;
      k = demandAtK1 > 0 ? earned / demandAtK1 : 1;
    } else {
      const sched = Math.min(playRemaining, scheduledEmission(day));
      const recycledBudget = rewardPool / 30; // smooth recycled inflows over ~a month
      const budget = sched + recycledBudget;
      k = budgetFactor(budget, demandAtK1);
      earned = demandAtK1 * k;
      // Pay from recycled pool first, then fresh emission.
      const fromPool = Math.min(earned, recycledBudget);
      rewardPool -= fromPool;
      const fresh = earned - fromPool;
      playRemaining -= fresh;
      emittedTotal += fresh;
    }
    if (s.model === 'legacy') emittedTotal += earned;

    // Repairs (cryptotrains has wear; legacy had none) and voluntary upgrades.
    let sinkSpend = 0;
    if (s.model === 'cryptotrains') {
      sinkSpend += cohorts.reduce((a, c) => a + c.count * repairDay[c.rarity], 0);
      sinkSpend += earned * s.upgradeSpend;
      sinkSpend = Math.min(sinkSpend, earned); // paid out of earnings
      burnedToday += sinkSpend * SINK_SPLIT.BURN;
      rewardPool += sinkSpend * SINK_SPLIT.REWARD_POOL;
    }
    unclaimed += earned - sinkSpend;

    // ---- 3. Claims and selling ----
    const claimed = unclaimed / s.claimEveryDays;
    unclaimed -= claimed;
    const tax = claimed * claimTaxRate(s.claimEveryDays);
    burnedToday += tax * CLAIM_TAX.SPLIT_BURN;
    if (s.model === 'cryptotrains') rewardPool += tax * CLAIM_TAX.SPLIT_REWARD_POOL;
    else burnedToday += tax * CLAIM_TAX.SPLIT_REWARD_POOL; // legacy: tax to treasury, call it out of circulation
    const net = claimed - tax;
    sellUsd += amm.sellRail(net * s.sellFraction);

    // Vesting unlocks
    const unlocked = unlockOnDay(day);
    circulatingFromUnlocks += unlocked;
    sellUsd += amm.sellRail(unlocked * s.unlockSellFraction);

    // ---- 4. Player economics → inflow ----
    const p2 = amm.price;
    const crateRail = DEPOT.CRATE_USD / p2;
    const netPerCrateDay =
      s.model === 'legacy'
        ? playRemaining > 0 ? (s.legacyUsdPerCrateDay ?? 0.6) / p2 : 0
        : Math.max(0, crateEvDay * k - crateRepairDay);
    const usdPerCrateDay = netPerCrateDay * p2 * (1 - claimTaxRate(s.claimEveryDays));
    const paybackDays = usdPerCrateDay > 0 ? DEPOT.CRATE_USD / usdPerCrateDay : Infinity;

    // Organic interest: bell curve around the peak day, with seeded noise.
    const hype = Math.exp(-(((day - s.inflowPeakDay) / (s.inflowPeakDay * 0.9)) ** 2));
    const ramp = Math.min(1, day / s.inflowPeakDay);
    const organic = s.peakInflow * Math.max(hype, s.inflowFloor * ramp);
    const attract = Math.min(3, (s.targetPaybackDays / Math.max(1, paybackDays)) ** s.elasticity);
    const newPlayers = Math.max(0, Math.round(organic * attract * (0.85 + 0.3 * rng())));

    // New players buy crates: RAIL from the market.
    const crates = newPlayers * s.cratesPerPlayer;
    if (crates > 0) {
      const railNeeded = crates * crateRail;
      buyUsd += amm.buyExactRail(railNeeded);
      if (s.model === 'cryptotrains') {
        burnedToday += railNeeded * DEPOT.SPLIT_BURN;
        rewardPool += railNeeded * DEPOT.SPLIT_REWARD_POOL;
      }
      // Distribute crate outcomes by rarity odds (expected counts).
      for (const r of RARITIES) cohorts.push({ rarity: r, mintDay: day, count: crates * RARITY[r].mintChance });
    }

    // Refurbish: retired trains come back if the remaining economics still pay back within a lifetime.
    if (retiredCrates > 0 && paybackDays * MILEAGE.REFURBISH_FRACTION < MILEAGE.LIFETIME_DAYS * 0.8) {
      const refurb = retiredCrates * 0.7;
      const railNeeded = refurb * crateRail * MILEAGE.REFURBISH_FRACTION;
      buyUsd += amm.buyExactRail(railNeeded);
      burnedToday += railNeeded * DEPOT.SPLIT_BURN;
      rewardPool += railNeeded * DEPOT.SPLIT_REWARD_POOL;
      for (const r of RARITIES) cohorts.push({ rarity: r, mintDay: day, count: refurb * RARITY[r].mintChance });
    }

    // Churn: base rate, worse when payback is hopeless.
    const churn = Math.min(0.2, s.baseChurn + (paybackDays > 180 ? 0.02 : 0) + (paybackDays > 365 ? 0.05 : 0));
    players = players * (1 - churn) + newPlayers;
    for (const c of cohorts) c.count *= 1 - churn;

    burnedTotal += burnedToday;
    stats.push({
      day,
      price: amm.price,
      players: Math.round(players),
      activeTrains: Math.round(activeTrains),
      k,
      emitted: emittedTotal,
      burned: burnedTotal,
      circulating: emittedTotal + circulatingFromUnlocks + s.initialLiquidityRail - burnedTotal,
      rewardPool,
      paybackDays,
      newPlayers,
      sellUsd,
      buyUsd,
    });
  }
  return stats;
}
