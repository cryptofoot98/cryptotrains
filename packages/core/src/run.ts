import { RUN } from './config';
import type { Rng } from './rng';
import { failPayout, successChance, type Route } from './routes';
import { conditionFactor, currentFuel, effectiveRating, mileageCap, type Train } from './train';

export interface RunResult {
  success: boolean;
  roll: number;
  chance: number;
  /** RAIL credited to the player's in-game balance (already scaled by budget factor). */
  reward: number;
  xpGained: number;
  train: Train; // updated copy
}

export class RunError extends Error {}

/**
 * Resolve one delivery run. Pure: returns an updated copy of the train.
 * `budgetFactor` (0..1] is the global emission throttle; see economy.budgetFactor.
 * `roll` is injected so the server can use a provably-fair roll instead of an Rng.
 */
export function resolveRun(
  train: Train,
  route: Route,
  now: number,
  budgetFactor: number,
  rollOrRng: number | Rng,
): RunResult {
  if (train.retired) throw new RunError('Train is retired: refurbish it to run again');
  const fuel = currentFuel(train, now);
  if (fuel < 1) throw new RunError('Not enough fuel');

  const chance = successChance(effectiveRating(train, route), route, conditionFactor(train.condition));
  const roll = typeof rollOrRng === 'number' ? rollOrRng : rollOrRng();
  const success = roll < chance;
  const gross = success ? route.reward : failPayout();
  const reward = Math.floor(gross * budgetFactor * 100) / 100;
  const xpGained = success ? 1 : 0;
  const mileage = train.mileage + 1;

  return {
    success,
    roll,
    chance,
    reward,
    xpGained,
    train: {
      ...train,
      fuel: fuel - 1,
      fuelUpdatedAt: now,
      condition: Math.max(0, train.condition - RUN.WEAR_PER_RUN),
      xp: train.xp + xpGained,
      mileage,
      retired: mileage >= mileageCap(train),
    },
  };
}
