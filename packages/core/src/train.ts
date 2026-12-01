import {
  AFFINITY, AFFINITY_BONUS, FAMILIES, LEVEL, MILEAGE, RARITIES, RARITY, RUN,
  type Family, type Rarity,
} from './config';
import { pickWeighted, type Rng } from './rng';
import type { Route } from './routes';

/** Immutable "genes" stored on-chain in the NFT. */
export interface TrainGenes {
  id: number;
  rarity: Rarity;
  family: Family;
  baseRating: number;
  /** Cosmetic seed for livery colours etc. */
  livery: number;
}

/** Mutable game state, held by the game server (and mirrored on-chain for level). */
export interface TrainState {
  level: number;
  xp: number;
  condition: number; // 0..1
  mileage: number; // lifetime runs used
  fuel: number; // fractional, regenerates
  fuelUpdatedAt: number; // ms timestamp
  retired: boolean;
}

export interface Train extends TrainGenes, TrainState {}

export function rollGenes(rng: Rng, id: number): TrainGenes {
  const rarity = pickWeighted(rng, RARITIES, RARITIES.map((r) => RARITY[r].mintChance));
  const cfg = RARITY[rarity];
  const baseRating = cfg.ratingMin + Math.floor(rng() * (cfg.ratingMax - cfg.ratingMin + 1));
  const family = FAMILIES[Math.floor(rng() * FAMILIES.length)];
  return { id, rarity, family, baseRating, livery: Math.floor(rng() * 2 ** 31) };
}

export function newTrain(genes: TrainGenes, now: number): Train {
  return {
    ...genes,
    level: 1,
    xp: 0,
    condition: 1,
    mileage: 0,
    fuel: RARITY[genes.rarity].fuel,
    fuelUpdatedAt: now,
    retired: false,
  };
}

export function maxFuel(t: TrainGenes): number {
  return RARITY[t.rarity].fuel;
}

export function mileageCap(t: TrainGenes): number {
  return RARITY[t.rarity].fuel * MILEAGE.LIFETIME_DAYS;
}

/** Fuel regenerates continuously: a full tank every 24h. */
export function currentFuel(t: Train, now: number): number {
  const cap = maxFuel(t);
  const perMs = cap / 86_400_000;
  return Math.min(cap, t.fuel + (now - t.fuelUpdatedAt) * perMs);
}

export function msUntilNextFuel(t: Train, now: number): number {
  const f = currentFuel(t, now);
  if (f >= 1) return 0;
  return ((1 - f) * 86_400_000) / maxFuel(t);
}

export function effectiveRating(t: Train, route?: Route): number {
  const levelBonus = (t.level - 1) * LEVEL.RATING_PER_LEVEL;
  const affinity = route && AFFINITY[t.family] === route.terrain ? AFFINITY_BONUS : 0;
  return t.baseRating + levelBonus + affinity;
}

/** Multiplier on success chance from wear: 1 above the threshold, linear to 0 below it. */
export function conditionFactor(condition: number): number {
  if (condition >= RUN.WEAR_THRESHOLD) return 1;
  return Math.max(0, condition / RUN.WEAR_THRESHOLD);
}

export function xpToNext(level: number): number {
  return LEVEL.XP_BASE * level;
}

export function levelUpCost(level: number): number {
  return Math.round(LEVEL.COST_BASE * LEVEL.COST_GROWTH ** (level - 1));
}

export function canLevelUp(t: Train): boolean {
  return t.level < LEVEL.MAX && t.xp >= xpToNext(t.level);
}

export function repairCost(t: Train): number {
  return Math.round(RARITY[t.rarity].repairFull * (1 - t.condition) * 100) / 100;
}
