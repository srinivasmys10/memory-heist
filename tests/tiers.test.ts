import { describe, expect, it } from 'vitest';
import { GRID } from '../src/config/constants';
import { HEIST_RULES, MAX_TIER, MIN_TIER, TIERS, clampTier, tierConfig } from '../src/config/tiers';

describe('tier table', () => {
  it('numbers tiers 1..N in order', () => {
    expect(TIERS.length).toBe(MAX_TIER);
    TIERS.forEach((t, i) => {
      expect(t.tier).toBe(i + 1);
    });
  });

  it('keeps every tier within the spec ranges', () => {
    for (const t of TIERS) {
      expect(t.gridSize % 2).toBe(1);
      expect(t.gridSize).toBeGreaterThanOrEqual(GRID.minSize);
      expect(t.gridSize).toBeLessThanOrEqual(GRID.maxSize);
      expect(t.glimpseMs).toBeGreaterThanOrEqual(3000);
      expect(t.glimpseMs).toBeLessThanOrEqual(12000);
      expect(t.tickMs).toBeGreaterThanOrEqual(250);
      expect(t.tickMs).toBeLessThanOrEqual(400);
      expect(t.lootCount).toBeGreaterThanOrEqual(1);
      expect(t.lootCount).toBeLessThanOrEqual(HEIST_RULES.maxLoot);
      expect(t.pathRange[0]).toBeLessThan(t.pathRange[1]);
      // The longest accepted path must fit the time limit at one move per tick.
      expect(t.pathRange[1] * t.tickMs).toBeLessThan(t.executeMs);
      expect(t.guardCount).toBeLessThanOrEqual(4);
      expect(t.guardVision).toBeGreaterThanOrEqual(2);
      expect(t.guardVision).toBeLessThanOrEqual(3);
      // A laser needs 2 off ticks in a row to be crossable (step tick + next boundary).
      expect(t.laserCycle[1]).toBeGreaterThanOrEqual(2);
      expect(t.doorCycle[0]).toBeGreaterThanOrEqual(1);
      expect(t.doorCycle[0] + t.doorCycle[1]).toBeLessThanOrEqual(HEIST_RULES.maxGlyphTicks);
      expect(t.laserCycle[0] + t.laserCycle[1]).toBeLessThanOrEqual(HEIST_RULES.maxGlyphTicks);
      expect(t.lootCount + Math.min(t.plateCount, HEIST_RULES.maxPlates)).toBeLessThanOrEqual(5);
    }
  });

  it('gets harder monotonically', () => {
    for (let i = 1; i < TIERS.length; i++) {
      const prev = TIERS[i - 1];
      const cur = TIERS[i];
      if (prev === undefined || cur === undefined) throw new Error('missing tier');
      expect(cur.gridSize).toBeGreaterThanOrEqual(prev.gridSize);
      expect(cur.glimpseMs).toBeLessThanOrEqual(prev.glimpseMs);
      expect(cur.tickMs).toBeLessThanOrEqual(prev.tickMs);
      expect(cur.guardCount).toBeGreaterThanOrEqual(prev.guardCount);
    }
    expect(TIERS[0]?.glimpseMs).toBe(12000);
    expect(TIERS[TIERS.length - 1]?.glimpseMs).toBe(3000);
  });

  it('follows the tier bands from the spec', () => {
    const guards = (tier: number): number => tierConfig(tier).guardCount;
    expect([1, 2].map(guards)).toEqual([0, 0]);
    expect([3, 4, 5].map(guards)).toEqual([1, 1, 1]);
    expect([6, 7, 8, 9].map(guards)).toEqual([2, 2, 2, 2]);
    for (let t = 10; t <= MAX_TIER; t++) expect(guards(t)).toBeGreaterThanOrEqual(3);
    expect(tierConfig(1).tutorial && tierConfig(2).tutorial).toBe(true);
    expect(tierConfig(3).tutorial).toBe(false);
    expect(tierConfig(3).doorCount).toBeGreaterThan(0);
    expect(tierConfig(6).laserCount).toBeGreaterThan(0);
    expect(tierConfig(10).plateCount + tierConfig(10).ventPairs).toBeGreaterThan(0);
  });

  it('clamps tier numbers', () => {
    expect(clampTier(0)).toBe(MIN_TIER);
    expect(clampTier(-5)).toBe(MIN_TIER);
    expect(clampTier(99)).toBe(MAX_TIER);
    expect(clampTier(Number.NaN)).toBe(MIN_TIER);
    expect(clampTier(3.4)).toBe(3);
    expect(tierConfig(99).tier).toBe(MAX_TIER);
  });
});
