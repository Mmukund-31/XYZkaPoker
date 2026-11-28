import { randomInt } from 'node:crypto';

/** Source of uniform random integers in [0, maxExclusive). Injected so tests can be deterministic. */
export interface Rng {
  int(maxExclusive: number): number;
}

/** Cryptographically secure RNG (Node's crypto.randomInt uses rejection sampling, so it is unbiased). */
export const cryptoRng: Rng = {
  int(maxExclusive: number) {
    return randomInt(maxExclusive);
  },
};

/** Deterministic PRNG (mulberry32) for tests and simulations only. Never use for real games. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    int(maxExclusive: number) {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      return Math.floor(r * maxExclusive);
    },
  };
}

/** Unbiased in-place Fisher-Yates shuffle. Returns the same array for convenience. */
export function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
  return items;
}
