import {
  ROUTE_BASE_DIFFICULTY, ROUTE_BASE_REWARD, ROUTE_COUNT, ROUTE_GROWTH, ROUTE_STEP,
  RUN, TERRAINS, type Terrain,
} from './config';

export interface Route {
  tier: number; // 1-based
  name: string;
  terrain: Terrain;
  difficulty: number;
  reward: number; // RAIL on success before the budget factor
}

const NAMES = [
  'Milk Run', 'Valley Freight', 'Harbour Link', 'City Loop', 'Highland Haul',
  'Coastal Express', 'Iron Pass', 'Night Metro', 'Summit Line', 'Transcontinental',
];

export const ROUTES: Route[] = Array.from({ length: ROUTE_COUNT }, (_, i) => ({
  tier: i + 1,
  name: NAMES[i] ?? `Route ${i + 1}`,
  terrain: TERRAINS[(i + 1) % TERRAINS.length],
  difficulty: ROUTE_BASE_DIFFICULTY + ROUTE_STEP * i,
  reward: round2(ROUTE_BASE_REWARD * ROUTE_GROWTH ** i),
}));

/** RAIL paid on a failed run, identical on every route. */
export function failPayout(): number {
  return ROUTE_BASE_REWARD * RUN.FAIL_PAYOUT;
}

export function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Success chance for a given effective rating on a route.
 * `conditionFactor` (0..1) comes from train wear; see trainConditionFactor.
 */
export function successChance(rating: number, route: Route, conditionFactor = 1): number {
  const p = logistic((rating - route.difficulty) / RUN.SCALE) * conditionFactor;
  return clamp(p, RUN.P_MIN, RUN.P_MAX);
}

/** Expected RAIL per run (before budget factor). */
export function expectedReward(rating: number, route: Route, conditionFactor = 1): number {
  const p = successChance(rating, route, conditionFactor);
  return p * route.reward + (1 - p) * failPayout();
}

export function bestRoute(ratingFor: (r: Route) => number, conditionFactor = 1): { route: Route; ev: number } {
  let best = { route: ROUTES[0], ev: -1 };
  for (const r of ROUTES) {
    const ev = expectedReward(ratingFor(r), r, conditionFactor);
    if (ev > best.ev) best = { route: r, ev };
  }
  return best;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

export function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
