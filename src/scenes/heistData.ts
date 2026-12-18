/**
 * Scene-data contracts for starting a heist. Scenes exchange plain data only (no references to
 * each other), so every reader validates what it receives.
 */
import { HEIST_MODES, type HeistMode } from '../config/constants';
import { clampTier } from '../config/tiers';
import type { HeistLink } from '../logic/links';
import { normalizeSeed, seedFromNumber } from '../logic/rng';

/** G5 per-run difficulty overrides chosen in the Briefing. */
export interface HeistOverrides {
  readonly noGuards: boolean;
  readonly noPeek: boolean;
  readonly fastTimer: boolean;
}

export const DEFAULT_HEIST_OVERRIDES: HeistOverrides = {
  noGuards: false,
  noPeek: false,
  fastTimer: false,
};

export interface HeistStart {
  readonly mode: HeistMode;
  readonly seed: string;
  readonly tier: number;
  readonly overrides: HeistOverrides;
}

/** A fresh random seed (UI only; the heist itself is deterministic from the seed). */
export function randomSeed(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return seedFromNumber(buf[0] ?? 0);
}

function field(data: object, key: string): unknown {
  return key in data ? (data as Record<string, unknown>)[key] : undefined;
}

export function readMode(data: object): HeistMode {
  const value = field(data, 'mode');
  return HEIST_MODES.find((mode) => mode === value) ?? 'new';
}

export function readTier(data: object): number | null {
  const value = field(data, 'tier');
  return typeof value === 'number' ? clampTier(value) : null;
}

export function readOverrides(data: object): HeistOverrides {
  const raw = field(data, 'overrides');
  if (typeof raw !== 'object' || raw === null) return DEFAULT_HEIST_OVERRIDES;
  const record = raw as Record<string, unknown>;
  return {
    noGuards: record['noGuards'] === true,
    noPeek: record['noPeek'] === true,
    fastTimer: record['fastTimer'] === true,
  };
}

export function readHeistStart(data: object): HeistStart {
  const seedValue = field(data, 'seed');
  const seed = typeof seedValue === 'string' ? normalizeSeed(seedValue) : null;
  return {
    mode: readMode(data),
    seed: seed ?? randomSeed(),
    tier: readTier(data) ?? 1,
    overrides: readOverrides(data),
  };
}

export function readSeed(data: object): string | null {
  const value = field(data, 'seed');
  return typeof value === 'string' ? normalizeSeed(value) : null;
}

/** A shared link waiting to open (set from the URL; taken by the title screen). */
let pendingLink: HeistLink | null = null;

export function setPendingLink(link: HeistLink): void {
  pendingLink = link;
}

export function takePendingLink(): HeistLink | null {
  const link = pendingLink;
  pendingLink = null;
  return link;
}
