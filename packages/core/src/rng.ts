/** Deterministic PRNG (mulberry32). Used by the simulator and the offline prototype. */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Turn the first 52 bits of a hex digest into a float in [0, 1).
 * The production server derives each roll as
 *   HMAC_SHA256(serverSeed, `${clientSeed}:${nonce}`)
 * and publishes sha256(serverSeed) in advance, so players can verify every run.
 */
export function rollFromHex(hex: string): number {
  const clean = hex.replace(/^0x/, '');
  if (clean.length < 13) throw new Error('digest too short');
  return parseInt(clean.slice(0, 13), 16) / 2 ** 52;
}

export function pickWeighted<T>(rng: Rng, items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}
