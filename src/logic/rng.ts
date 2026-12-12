/**
 * Seeded pseudo-random numbers. Pure and deterministic: a heist is fully defined by
 * (seed, tier), so every random choice in the game goes through an `Rng` from here.
 */
export type Rng = () => number;

/** mulberry32: fast 32-bit PRNG. Returns floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [min, max], both inclusive. */
export function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** FNV-1a 32-bit hash, used to turn text seeds (e.g. "abc123", dates) into numeric seeds. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Seed text format: lowercase letters and digits, 1-12 characters. */
export const SEED_PATTERN = /^[a-z0-9]{1,12}$/;
export const SEED_LENGTH = 6;
const SEED_SPACE = 36 ** SEED_LENGTH;

/** Normalises user/URL input into a seed, or null if it cannot be one. */
export function normalizeSeed(input: string): string | null {
  const seed = input.trim().toLowerCase();
  return SEED_PATTERN.test(seed) ? seed : null;
}

/** A 6-character base-36 seed from any 32-bit number (e.g. crypto.getRandomValues output). */
export function seedFromNumber(value: number): string {
  const n = (value >>> 0) % SEED_SPACE;
  return n.toString(36).padStart(SEED_LENGTH, '0');
}

/** The PRNG for a heist: fully determined by (seed, tier). */
export function heistRng(seed: string, tier: number): Rng {
  return mulberry32(hashString(`${seed}|${tier}`));
}

/** Fisher-Yates shuffle in place, driven by `rng`. */
export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = items[i];
    const b = items[j];
    if (a === undefined || b === undefined) continue;
    items[i] = b;
    items[j] = a;
  }
  return items;
}

/** Uniform pick from a non-empty list. */
export function pick<T>(rng: Rng, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) throw new Error('pick() from an empty list');
  return item;
}
