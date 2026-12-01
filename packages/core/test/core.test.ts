import { describe, expect, it } from 'vitest';
import {
  CLAIM_TAX, PLAY_POOL, RARITIES, RARITY, ROUTES, RUN, TOKEN,
  bestRoute, budgetFactor, claimTaxRate, crateExpectedNetPerDay, currentFuel, effectiveRating,
  expectedReward, mileageCap, mulberry32, newTrain, rarityTable, resolveRun, rollFromHex,
  rollGenes, scheduledEmission, splitClaim, successChance, RunError,
} from '../src';

const DAY = 86_400_000;

describe('config invariants', () => {
  it('crate odds sum to 1', () => {
    const total = RARITIES.reduce((s, r) => s + RARITY[r].mintChance, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it('token allocation sums to 1', () => {
    const total = Object.values(TOKEN.ALLOCATION).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it('emission schedule never exceeds the play pool', () => {
    let total = 0;
    for (let d = 0; d < 365 * 30; d++) total += scheduledEmission(d);
    expect(total).toBeLessThanOrEqual(PLAY_POOL);
    expect(total).toBeGreaterThan(PLAY_POOL * 0.99);
  });
});

describe('route maths', () => {
  it('success chance is monotonic in rating and clamped', () => {
    const r = ROUTES[4];
    expect(successChance(r.difficulty, r)).toBeCloseTo(0.5, 5);
    expect(successChance(r.difficulty + 40, r)).toBeGreaterThan(successChance(r.difficulty, r));
    expect(successChance(0, r)).toBe(RUN.P_MIN);
    expect(successChance(10_000, r)).toBe(RUN.P_MAX);
  });

  it('weak trains cannot farm hard routes by failing (regression)', () => {
    // A common train should prefer an easy route, not the hardest one.
    const { route } = bestRoute(() => 110);
    expect(route.tier).toBeLessThanOrEqual(2);
  });

  it('better trains prefer harder routes', () => {
    const tiers = RARITIES.map((r) => rarityTable().find((x) => x.rarity === r)!.bestRouteTier);
    for (let i = 1; i < tiers.length; i++) expect(tiers[i]).toBeGreaterThanOrEqual(tiers[i - 1]);
  });

  it('EV-optimal routes sit in a sane win-rate band', () => {
    for (const row of rarityTable()) {
      expect(row.winChance).toBeGreaterThan(0.6);
      expect(row.winChance).toBeLessThan(0.95);
    }
  });

  it('higher rarity earns more per day, net of repairs', () => {
    const t = rarityTable();
    for (let i = 1; i < t.length; i++) expect(t[i].netPerDay).toBeGreaterThan(t[i - 1].netPerDay);
  });

  it('expected reward never exceeds the route reward', () => {
    for (const r of ROUTES) expect(expectedReward(1000, r)).toBeLessThanOrEqual(r.reward);
  });

  it('an average crate pays back in 40 to 90 days at launch price and k = 1', () => {
    const payback = 40 / 0.02 / crateExpectedNetPerDay();
    expect(payback).toBeGreaterThan(40);
    expect(payback).toBeLessThan(90);
  });
});

describe('trains and runs', () => {
  it('genes roll inside the rarity band', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 2000; i++) {
      const g = rollGenes(rng, i);
      expect(g.baseRating).toBeGreaterThanOrEqual(RARITY[g.rarity].ratingMin);
      expect(g.baseRating).toBeLessThanOrEqual(RARITY[g.rarity].ratingMax);
    }
  });

  it('rarity distribution matches crate odds', () => {
    const rng = mulberry32(1);
    const counts: Record<string, number> = {};
    const N = 100_000;
    for (let i = 0; i < N; i++) {
      const g = rollGenes(rng, i);
      counts[g.rarity] = (counts[g.rarity] ?? 0) + 1;
    }
    for (const r of RARITIES) expect(counts[r] / N).toBeCloseTo(RARITY[r].mintChance, 2);
  });

  it('fuel regenerates to full in 24h and no further', () => {
    const t = { ...newTrain({ id: 1, rarity: 'Rare', family: 'Diesel', baseRating: 200, livery: 0 }, 0), fuel: 0 };
    expect(currentFuel(t, DAY / 2)).toBeCloseTo(2, 5);
    expect(currentFuel(t, DAY * 3)).toBe(4);
  });

  it('a run consumes fuel, adds wear, mileage and pays scaled reward', () => {
    const t = newTrain({ id: 1, rarity: 'Common', family: 'Steam', baseRating: 120, livery: 0 }, 0);
    const route = ROUTES[0];
    const win = resolveRun(t, route, 0, 0.5, 0);
    expect(win.success).toBe(true);
    expect(win.reward).toBeCloseTo(route.reward * 0.5, 2);
    expect(win.train.fuel).toBeCloseTo(1, 5);
    expect(win.train.condition).toBeCloseTo(1 - RUN.WEAR_PER_RUN, 5);
    expect(win.train.mileage).toBe(1);

    const loss = resolveRun(t, route, 0, 1, 0.9999);
    expect(loss.success).toBe(false);
    expect(loss.xpGained).toBe(0);
  });

  it('refuses to run without fuel', () => {
    const t = { ...newTrain({ id: 1, rarity: 'Common', family: 'Steam', baseRating: 120, livery: 0 }, 0), fuel: 0.5 };
    expect(() => resolveRun(t, ROUTES[0], 0, 1, 0)).toThrow(RunError);
  });

  it('retires a train at its mileage cap', () => {
    const t = newTrain({ id: 1, rarity: 'Common', family: 'Steam', baseRating: 120, livery: 0 }, 0);
    const near = { ...t, mileage: mileageCap(t) - 1 };
    const res = resolveRun(near, ROUTES[0], 0, 1, 0);
    expect(res.train.retired).toBe(true);
    expect(() => resolveRun(res.train, ROUTES[0], DAY, 1, 0)).toThrow(RunError);
  });

  it('terrain affinity adds rating', () => {
    const t = newTrain({ id: 1, rarity: 'Common', family: 'Steam', baseRating: 120, livery: 0 }, 0);
    const mountain = ROUTES.find((r) => r.terrain === 'Mountain')!;
    const plains = ROUTES.find((r) => r.terrain === 'Plains')!;
    expect(effectiveRating(t, mountain)).toBeGreaterThan(effectiveRating(t, plains));
  });
});

describe('economy', () => {
  it('claim tax decays linearly to zero', () => {
    expect(claimTaxRate(0)).toBeCloseTo(CLAIM_TAX.MAX);
    expect(claimTaxRate(CLAIM_TAX.DECAY_DAYS / 2)).toBeCloseTo(CLAIM_TAX.MAX / 2);
    expect(claimTaxRate(CLAIM_TAX.DECAY_DAYS)).toBe(0);
    expect(claimTaxRate(100)).toBe(0);
    const s = splitClaim(1000, 0);
    expect(s.net + s.burned + s.recycled).toBeCloseTo(1000);
  });

  it('budget factor caps total payout at the budget', () => {
    expect(budgetFactor(100, 50)).toBe(1);
    expect(budgetFactor(100, 400)).toBeCloseTo(0.25);
    expect(budgetFactor(100, 0)).toBe(1);
  });
});

describe('provably-fair rolls', () => {
  it('maps a digest into [0,1)', () => {
    expect(rollFromHex('0'.repeat(64))).toBe(0);
    expect(rollFromHex('f'.repeat(64))).toBeLessThan(1);
    expect(rollFromHex('0x8' + '0'.repeat(63))).toBeCloseTo(0.5);
  });
});
