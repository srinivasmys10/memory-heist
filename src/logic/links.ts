/**
 * Shareable heist links: `#seed=abc123&tier=4`. A heist is fully defined by (seed, tier), so a
 * link replays the exact same room for anyone. Pure (URLSearchParams only).
 */
import { MAX_TIER, MIN_TIER } from '../config/tiers';
import { normalizeSeed } from './rng';

export interface HeistLink {
  readonly seed: string;
  readonly tier: number;
}

/** Accepts '#seed=..&tier=..' (with or without '#'). Null unless both parts are valid. */
export function parseHeistLink(hash: string): HeistLink | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const seedText = params.get('seed');
  const tierText = params.get('tier');
  if (seedText === null || tierText === null || !/^\d{1,2}$/.test(tierText)) return null;
  const seed = normalizeSeed(seedText);
  const tier = Number(tierText);
  if (seed === null || tier < MIN_TIER || tier > MAX_TIER) return null;
  return { seed, tier };
}

export function heistLinkHash(link: HeistLink): string {
  return `#seed=${link.seed}&tier=${link.tier}`;
}

/** `base` is the page URL; any existing hash is replaced. */
export function heistLinkUrl(base: string, link: HeistLink): string {
  const i = base.indexOf('#');
  return `${i >= 0 ? base.slice(0, i) : base}${heistLinkHash(link)}`;
}
