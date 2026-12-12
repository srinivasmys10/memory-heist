/**
 * Adaptive difficulty. Pure: after every heist the player's "Continue" tier is recomputed from
 * their recent history. Raise after a run of clean, calm escapes; lower after repeated
 * failures; otherwise hold. Always one step at most, always within [MIN_TIER, MAX_TIER].
 */
import { ADAPTIVE, MAX_TIER, MIN_TIER, clampTier } from '../config/tiers';
import type { HeistRecord } from './scoring';

export type AdaptiveRecord = Pick<
  HeistRecord,
  'mode' | 'tier' | 'outcome' | 'heat' | 'executeUsedMs' | 'executeLimitMs'
>;

export interface AdaptiveConfig {
  readonly window: number;
  readonly raiseMaxHeat: number;
  readonly raiseMaxTimeRatio: number;
  readonly lowerFailures: number;
}

export type TierChange = 'up' | 'down' | 'hold';
/**
 * clean-run: raised. struggling: lowered. top/bottom: would move but is at the edge.
 * steady: a full window at this tier that was not clean or calm enough. warming-up: not enough
 * heists at this tier yet.
 */
export type TierReason = 'clean-run' | 'struggling' | 'top' | 'bottom' | 'steady' | 'warming-up';

export interface TierDecision {
  readonly from: number;
  readonly to: number;
  readonly change: TierChange;
  readonly reason: TierReason;
}

export function timeRatio(r: AdaptiveRecord): number {
  return r.executeLimitMs > 0 ? r.executeUsedMs / r.executeLimitMs : 1;
}

/** `history` oldest first (the just-finished heist last). */
export function nextTier(
  history: readonly AdaptiveRecord[],
  current: number,
  config: AdaptiveConfig = ADAPTIVE,
): TierDecision {
  const from = clampTier(current);
  const hold = (reason: TierReason): TierDecision => ({ from, to: from, change: 'hold', reason });
  const window = history.filter((r) => r.mode !== 'daily').slice(-Math.max(1, config.window));
  const here = window.filter((r) => r.tier === from);

  const failures = here.filter((r) => r.outcome !== 'escaped').length;
  if (failures >= config.lowerFailures) {
    return from > MIN_TIER
      ? { from, to: from - 1, change: 'down', reason: 'struggling' }
      : hold('bottom');
  }
  if (here.length < config.window) return hold('warming-up');

  const heat = here.reduce((sum, r) => sum + r.heat, 0);
  const avgTime = here.reduce((sum, r) => sum + timeRatio(r), 0) / here.length;
  const clean = here.every((r) => r.outcome === 'escaped');
  if (clean && heat <= config.raiseMaxHeat && avgTime <= config.raiseMaxTimeRatio) {
    return from < MAX_TIER
      ? { from, to: from + 1, change: 'up', reason: 'clean-run' }
      : hold('top');
  }
  return hold('steady');
}

export const TIER_REASON_TEXT: Readonly<Record<TierReason, string>> = {
  'clean-run': 'three clean, calm escapes in a row',
  struggling: 'a couple of tough runs, so one step easier',
  top: 'you are at the top tier',
  bottom: 'this is the first tier',
  steady: 'holding: escape cleanly three times to move up',
  'warming-up': 'holding: a few more heists at this tier first',
};
