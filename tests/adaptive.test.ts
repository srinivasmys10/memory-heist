import { describe, expect, it } from 'vitest';
import { ADAPTIVE, MAX_TIER, MIN_TIER } from '../src/config/tiers';
import { nextTier, type AdaptiveRecord } from '../src/logic/adaptive';
import { mulberry32 } from '../src/logic/rng';

const win = (tier: number, over: Partial<AdaptiveRecord> = {}): AdaptiveRecord => ({
  mode: 'continue',
  tier,
  outcome: 'escaped',
  heat: 0,
  executeUsedMs: 20_000,
  executeLimitMs: 60_000,
  ...over,
});
const fail = (tier: number, outcome: 'timeout' | 'caught' = 'caught'): AdaptiveRecord =>
  win(tier, { outcome, heat: 3 });

describe('nextTier', () => {
  it('raises one step after three clean, calm escapes at the current tier', () => {
    expect(nextTier([win(4), win(4), win(4)], 4)).toEqual({
      from: 4,
      to: 5,
      change: 'up',
      reason: 'clean-run',
    });
  });

  it('holds while warming up, or when the run was not clean or calm enough', () => {
    expect(nextTier([win(4), win(4)], 4).change).toBe('hold');
    expect(nextTier([win(4), win(4)], 4).reason).toBe('warming-up');
    expect(nextTier([win(4), win(4, { heat: 1 }), win(4, { heat: 1 })], 4).reason).toBe('steady'); // too much Heat
    expect(nextTier([win(4), win(4), win(4, { executeUsedMs: 59_000 })], 4).to).toBe(5); // average still good
    const slow = win(4, { executeUsedMs: 55_000 });
    expect(nextTier([slow, slow, slow], 4).reason).toBe('steady');
    expect(nextTier([win(4), fail(4), win(4)], 4).change).toBe('hold'); // one failure: hold
  });

  it('lowers one step after repeated failures', () => {
    expect(nextTier([win(6), fail(6), fail(6, 'timeout')], 6)).toEqual({
      from: 6,
      to: 5,
      change: 'down',
      reason: 'struggling',
    });
    expect(nextTier([fail(6), fail(6)], 6).to).toBe(5);
  });

  it('only looks at the last three heists', () => {
    expect(nextTier([fail(5), fail(5), win(5), win(5), win(5)], 5).to).toBe(6);
    expect(nextTier([win(5), win(5), win(5), fail(5), fail(5)], 5).to).toBe(4);
  });

  it('ignores replays of other tiers and Daily Heists', () => {
    expect(nextTier([win(2), win(2), win(2)], 5).change).toBe('hold');
    expect(nextTier([fail(9), fail(9), fail(9)], 5).change).toBe('hold');
    expect(nextTier([win(5), win(5), win(5, { mode: 'daily' })], 5).change).toBe('hold');
    expect(nextTier([win(5), win(5), win(5, { mode: 'daily' }), win(5)], 5).to).toBe(6);
  });

  it('never leaves [MIN_TIER, MAX_TIER]', () => {
    expect(nextTier([win(MAX_TIER), win(MAX_TIER), win(MAX_TIER)], MAX_TIER)).toMatchObject({
      to: MAX_TIER,
      reason: 'top',
    });
    expect(nextTier([fail(1), fail(1), fail(1)], 1)).toMatchObject({
      to: MIN_TIER,
      reason: 'bottom',
    });
    expect(nextTier([], 0).to).toBe(MIN_TIER);
    expect(nextTier([], 99).to).toBe(MAX_TIER);
    expect(nextTier([], Number.NaN).to).toBe(MIN_TIER);
  });

  it('random histories: always in bounds and at most one step', () => {
    const rng = mulberry32(8);
    for (let trial = 0; trial < 2000; trial++) {
      const current = 1 + Math.floor(rng() * MAX_TIER);
      const history: AdaptiveRecord[] = Array.from({ length: Math.floor(rng() * 6) }, () => {
        const tier = rng() < 0.7 ? current : 1 + Math.floor(rng() * MAX_TIER);
        return rng() < 0.5
          ? win(tier, { heat: Math.floor(rng() * 2), executeUsedMs: rng() * 60_000 })
          : fail(tier);
      });
      const d = nextTier(history, current);
      expect(d.to).toBeGreaterThanOrEqual(MIN_TIER);
      expect(d.to).toBeLessThanOrEqual(MAX_TIER);
      expect(Math.abs(d.to - d.from)).toBeLessThanOrEqual(1);
      expect(d.change === 'hold').toBe(d.to === d.from);
    }
    expect(ADAPTIVE.window).toBe(3);
  });
});
