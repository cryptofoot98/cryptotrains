import type { Scenario } from './model';

const base: Omit<Scenario, 'name' | 'model'> = {
  days: 540,
  seed: 42,
  initialPriceUsd: 0.02,
  initialLiquidityRail: 50_000_000, // + $1M USD side
  peakInflow: 1500,
  inflowPeakDay: 120,
  inflowFloor: 0.15,
  targetPaybackDays: 60,
  elasticity: 1.2,
  cratesPerPlayer: 2,
  baseChurn: 0.01,
  sellFraction: 0.8,
  claimEveryDays: 10,
  upgradeSpend: 0.1,
  unlockSellFraction: 0.5,
};

export const SCENARIOS: Scenario[] = [
  { ...base, name: 'Legacy model (USD-pegged rewards, no caps)', model: 'legacy', legacyUsdPerCrateDay: 0.7 },
  { ...base, name: 'CryptoTrains: base case', model: 'cryptotrains' },
  { ...base, name: 'CryptoTrains: bear market (half the interest, weak retention)', model: 'cryptotrains', peakInflow: 750, inflowFloor: 0.05 },
  { ...base, name: 'CryptoTrains: viral (3x interest)', model: 'cryptotrains', peakInflow: 4500 },
  {
    ...base,
    name: 'CryptoTrains: mercenary players (sell 100%, claim every 3 days)',
    model: 'cryptotrains',
    sellFraction: 1,
    claimEveryDays: 3,
  },
];
