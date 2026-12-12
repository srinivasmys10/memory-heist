import { describe, expect, it } from 'vitest';
import { makeGuard } from '../src/logic/guards';
import { parseGrid } from '../src/logic/grid';
import { HazardMap, NO_HAZARDS, cycleActive, type CycleSpec } from '../src/logic/hazards';
import { v } from './helpers';

const pattern = (c: CycleSpec, n: number): string =>
  Array.from({ length: n }, (_, t) => (cycleActive(c, t) ? '1' : '0')).join('');

describe('door and laser cycles', () => {
  it('repeat on/off on a fixed beat', () => {
    expect(pattern({ pos: v(0, 0), on: 3, off: 2, offset: 0 }, 10)).toBe('1110011100');
    expect(pattern({ pos: v(0, 0), on: 3, off: 2, offset: 2 }, 10)).toBe('1001110011');
    expect(pattern({ pos: v(0, 0), on: 0, off: 0, offset: 0 }, 3)).toBe('000');
  });
});

describe('HazardMap', () => {
  const grid = parseGrid([
    '#########',
    '#S.D.Z.E#',
    '#.......#',
    '#P.....V#',
    '#V..L..D#',
    '#########',
  ]);
  const door: CycleSpec = { pos: v(3, 1), on: 2, off: 2, offset: 0 };
  const laser: CycleSpec = { pos: v(5, 1), on: 1, off: 2, offset: 0 };
  const guard = makeGuard('A', [v(1, 2), v(2, 2), v(3, 2)], 1, 0, 2);
  const map = new HazardMap(
    grid,
    {
      doors: [door],
      lasers: [laser],
      guards: [guard],
      plates: [{ plate: v(1, 3), door: v(7, 4) }],
      vents: [{ a: v(7, 3), b: v(1, 4) }],
    },
    200,
  );

  it('uses the least common multiple of all cycles as its period', () => {
    expect(map.period).toBe(12); // doors 4, laser 3, guard 4
    expect(new HazardMap(grid, NO_HAZARDS, 50).period).toBe(1);
  });

  it('caps the period at the horizon', () => {
    const long = new HazardMap(
      grid,
      { ...NO_HAZARDS, doors: [door], lasers: [{ ...laser, on: 4, off: 3 }] },
      5,
    );
    expect(long.period).toBe(5);
  });

  it('matches the cycles tick by tick', () => {
    for (let t = 0; t < 30; t++) {
      expect(map.doorClosed(3, 1, t)).toBe(!cycleActive(door, t));
      expect(map.laserOn(5, 1, t)).toBe(cycleActive(laser, t));
      expect(map.doorClosed(4, 1, t)).toBe(false);
    }
  });

  it('marks guard vision for each tick', () => {
    // Tick 0: guard at (1,2) facing right, range 2.
    expect(map.seen(1, 2, 0)).toBe(true);
    expect(map.seen(2, 2, 0)).toBe(true);
    expect(map.seen(3, 3, 0)).toBe(true);
    expect(map.seen(5, 2, 0)).toBe(false);
    // Tick 2: at (3,2) facing left.
    expect(map.seen(1, 2, 2)).toBe(true);
    expect(map.seen(4, 2, 2)).toBe(false);
    expect(map.nearestGuardDistance(v(5, 2), 2)).toBe(2);
  });

  it('locks plate doors until the plate is pressed, and pairs vents', () => {
    expect(map.plateIndex(1, 3)).toBe(0);
    expect(map.plateDoorIndex(7, 4)).toBe(0);
    expect(map.entryBlocked(7, 4, 0, 0)).toBe(true);
    expect(map.entryBlocked(7, 4, 0, 1)).toBe(false);
    expect(map.ventPartner(7, 3)).toEqual(v(1, 4));
    expect(map.ventPartner(1, 4)).toEqual(v(7, 3));
    expect(map.ventPartner(2, 2)).toBeNull();
  });
});
