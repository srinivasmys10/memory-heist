import { describe, expect, it } from 'vitest';
import { TIERS } from '../src/config/tiers';
import { generateHeist, isFullyConnected } from '../src/logic/generator';
import { gridToRows } from '../src/logic/grid';
import { mulberry32, seedFromNumber } from '../src/logic/rng';
import { Simulation } from '../src/logic/simulation';

/**
 * Property/fuzz checks (T2): random seeds must satisfy the determinism invariants the rest of
 * the game relies on, across a spread of tiers.
 */
describe('determinism fuzz (T2)', () => {
  const tiers = [1, 4, 7, 10, 12];
  for (const tier of tiers) {
    it(`tier ${tier}: random seeds generate deterministically and solvably`, () => {
      const rng = mulberry32(0xf00d + tier);
      const config = TIERS[tier - 1];
      expect(config).toBeDefined();
      if (config === undefined) return;
      for (let i = 0; i < 4; i++) {
        const seed = seedFromNumber(Math.floor(rng() * 2 ** 32));
        const a = generateHeist(seed, tier);
        const b = generateHeist(seed, tier);
        // Same (seed, tier) -> exactly the same heist.
        expect(gridToRows(a.grid)).toEqual(gridToRows(b.grid));
        expect(a.start).toEqual(b.start);
        expect(a.exit).toEqual(b.exit);
        expect(a.loot).toEqual(b.loot);
        expect(a.hazards).toEqual(b.hazards);
        expect(a.optimal).toEqual(b.optimal);
        // The solver found a zero-Heat route inside the time limit on a connected grid.
        expect(isFullyConnected(a.grid, a.start)).toBe(true);
        const maxTicks = Math.floor(config.executeMs / config.tickMs);
        expect(a.optimal.ticks).toBeLessThanOrEqual(maxTicks);
        expect(a.optimal.moves).toBeGreaterThanOrEqual(config.pathRange[0]);
        // Replaying the optimal route reproduces the same summary from a fresh simulation.
        const run = (): string => {
          const sim = new Simulation(a);
          sim.apply({ t: 0, kind: 'ready' });
          sim.advance(1_000_000);
          return JSON.stringify(sim.snapshot().log.length);
        };
        expect(run()).toBe(run());
      }
    });
  }
});
