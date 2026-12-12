import { describe, expect, it } from 'vitest';
import { HEIST_RULES, TIERS } from '../src/config/tiers';
import { generateHeist, isFullyConnected, type Heist } from '../src/logic/generator';
import { guardWalkable } from '../src/logic/guards';
import {
  Tile,
  corridorAxis,
  directionBetween,
  findTiles,
  gridToRows,
  tileAt,
} from '../src/logic/grid';
import { HazardMap } from '../src/logic/hazards';
import { mulberry32, seedFromNumber } from '../src/logic/rng';
import { solve } from '../src/logic/solver';

const reverify = (h: Heist, maxTicks: number): ReturnType<typeof solve> =>
  solve({
    grid: h.grid,
    start: h.start,
    exit: h.exit,
    loot: h.loot,
    maxTicks,
    dynamics: new HazardMap(h.grid, h.hazards, h.horizon).dynamics(),
    plates: h.hazards.plates,
    vents: h.hazards.vents,
  });

const SEEDS_PER_TIER = 25;
const seeds = (tier: number): string[] => {
  const rng = mulberry32(1000 + tier);
  return Array.from({ length: SEEDS_PER_TIER }, () => seedFromNumber(Math.floor(rng() * 2 ** 32)));
};

describe('generateHeist determinism', () => {
  it('produces the same heist for the same (seed, tier)', () => {
    for (const tier of [1, 5, 12]) {
      const a = generateHeist('abc123', tier);
      const b = generateHeist('abc123', tier);
      expect(gridToRows(a.grid)).toEqual(gridToRows(b.grid));
      expect(a.start).toEqual(b.start);
      expect(a.exit).toEqual(b.exit);
      expect(a.loot).toEqual(b.loot);
      expect(a.optimal).toEqual(b.optimal);
      expect(a.hazards).toEqual(b.hazards);
    }
  });

  it('normalises the seed (case, spaces)', () => {
    expect(gridToRows(generateHeist(' ABC123', 3).grid)).toEqual(
      gridToRows(generateHeist('abc123', 3).grid),
    );
  });

  it('produces different heists for different seeds and tiers', () => {
    const rows = new Set([
      gridToRows(generateHeist('aaaaaa', 4).grid).join('/'),
      gridToRows(generateHeist('bbbbbb', 4).grid).join('/'),
      gridToRows(generateHeist('cccccc', 4).grid).join('/'),
    ]);
    expect(rows.size).toBe(3);
    expect(gridToRows(generateHeist('abc123', 3).grid).join('/')).not.toBe(
      gridToRows(generateHeist('abc123', 4).grid).join('/'),
    );
  });

  it('rejects invalid seeds', () => {
    expect(() => generateHeist('not a seed!', 1)).toThrow(/Invalid seed/);
  });
});

describe('generateHeist constraints (every tier, many seeds)', () => {
  for (const config of TIERS) {
    it(`tier ${config.tier}: ${SEEDS_PER_TIER} seeds are valid and solvable`, () => {
      const maxTicks = Math.floor(config.executeMs / config.tickMs);
      for (const seed of seeds(config.tier)) {
        const h = generateHeist(seed, config.tier);
        const n = config.gridSize;
        expect(h.grid.width).toBe(n);
        expect(h.grid.height).toBe(n);
        for (let i = 0; i < n; i++) {
          expect(tileAt(h.grid, i, 0)).toBe(Tile.Wall);
          expect(tileAt(h.grid, i, n - 1)).toBe(Tile.Wall);
          expect(tileAt(h.grid, 0, i)).toBe(Tile.Wall);
          expect(tileAt(h.grid, n - 1, i)).toBe(Tile.Wall);
        }
        expect(findTiles(h.grid, Tile.Start)).toEqual([h.start]);
        expect(findTiles(h.grid, Tile.Exit)).toEqual([h.exit]);
        expect(findTiles(h.grid, Tile.Loot)).toHaveLength(config.lootCount);
        expect(h.loot).toHaveLength(config.lootCount);
        expect(isFullyConnected(h.grid, h.start)).toBe(true);

        // Hazard counts match the tier, on the right tiles.
        const hz = h.hazards;
        const plates = Math.min(config.plateCount, HEIST_RULES.maxPlates);
        expect(hz.doors).toHaveLength(config.doorCount);
        expect(hz.lasers).toHaveLength(config.laserCount);
        expect(hz.guards).toHaveLength(config.guardCount);
        expect(hz.plates).toHaveLength(plates);
        expect(hz.vents).toHaveLength(Math.min(config.ventPairs, HEIST_RULES.maxVentPairs));
        expect(findTiles(h.grid, Tile.Door)).toHaveLength(config.doorCount + plates);
        expect(findTiles(h.grid, Tile.Laser)).toHaveLength(config.laserCount);
        for (const c of [...hz.doors, ...hz.lasers, ...hz.plates.map((p) => ({ pos: p.door }))]) {
          expect(corridorAxis(h.grid, c.pos.x, c.pos.y)).not.toBeNull();
        }
        for (const g of hz.guards) {
          expect(g.vision).toBe(config.guardVision);
          g.path.forEach((p, i) => {
            expect(guardWalkable(h.grid, p.x, p.y)).toBe(true);
            const prev = g.path[i - 1];
            if (prev !== undefined) expect(directionBetween(prev, p)).not.toBeNull();
          });
        }

        // Not trivial, not impossible: a zero-Heat route inside the time limit.
        expect(h.optimal.moves).toBeGreaterThanOrEqual(config.pathRange[0]);
        expect(h.optimal.moves).toBeLessThanOrEqual(config.pathRange[1] + HEIST_RULES.pathSlack);
        expect(h.optimal.ticks).toBeLessThanOrEqual(maxTicks);
        // Independently re-verified by the solver with all hazards.
        const check = reverify(h, maxTicks);
        expect(check?.ticks).toBe(h.optimal.ticks);
      }
    });
  }
});
