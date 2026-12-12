import { describe, expect, it } from 'vitest';
import {
  cycleTicks,
  guardPose,
  makeGuard,
  pingPong,
  ticksAtRouteIndex,
  visionTiles,
} from '../src/logic/guards';
import { parseGrid } from '../src/logic/grid';
import { v } from './helpers';

const path = [v(1, 1), v(2, 1), v(3, 1), v(3, 2)];

describe('patrol routes', () => {
  it('ping-pongs a path into a closed loop', () => {
    expect(pingPong(path)).toEqual([v(1, 1), v(2, 1), v(3, 1), v(3, 2), v(3, 1), v(2, 1)]);
    expect(pingPong([v(0, 0), v(1, 0)])).toEqual([v(0, 0), v(1, 0)]);
    expect(() => pingPong([v(0, 0)])).toThrow();
  });

  it('rejects non-adjacent paths and bad speeds', () => {
    expect(() => makeGuard('A', [v(0, 0), v(2, 0)], 1, 0, 2)).toThrow(/adjacent/);
    expect(() => makeGuard('A', path, 0, 0, 2)).toThrow(/speed/);
    expect(() => makeGuard('A', path, 1.5, 0, 2)).toThrow(/speed/);
  });

  it('walks one tile per tick, facing the next tile, and repeats', () => {
    const g = makeGuard('A', path, 1, 0, 2);
    expect(cycleTicks(g)).toBe(6);
    const poses = [0, 1, 2, 3, 4, 5, 6].map((t) => guardPose(g, t));
    expect(poses.map((p) => p.pos)).toEqual([
      v(1, 1),
      v(2, 1),
      v(3, 1),
      v(3, 2),
      v(3, 1),
      v(2, 1),
      v(1, 1),
    ]);
    expect(poses.map((p) => p.facing)).toEqual([
      'right',
      'right',
      'down',
      'up',
      'left',
      'left',
      'right',
    ]);
  });

  it('applies the offset and speed', () => {
    const g = makeGuard('B', path, 1, 2, 2);
    expect(guardPose(g, 0).pos).toEqual(v(3, 1));
    expect(guardPose(g, -2).pos).toEqual(v(1, 1));
    const fast = makeGuard('C', path, 2, 0, 2);
    expect(cycleTicks(fast)).toBe(3);
    expect([0, 1, 2, 3].map((t) => guardPose(fast, t).pos)).toEqual([
      v(1, 1),
      v(3, 1),
      v(3, 1),
      v(1, 1),
    ]);
  });

  it('reports the ticks a guard is at each end (glimpse labels)', () => {
    const g = makeGuard('A', path, 1, 1, 2);
    expect(ticksAtRouteIndex(g, 0)).toEqual([5]);
    expect(ticksAtRouteIndex(g, 3)).toEqual([2]);
    expect(ticksAtRouteIndex(g, 1)).toEqual([0]);
    expect(ticksAtRouteIndex(makeGuard('D', path, 1, 0, 2), 1)).toEqual([1]);
  });
});

describe('vision cone', () => {
  const grid = parseGrid([
    '#########',
    '#.......#',
    '#.......#',
    '#...#...#',
    '#.......#',
    '#########',
  ]);
  const idx = (x: number, y: number): number => y * grid.width + x;
  const cone = (
    x: number,
    y: number,
    facing: 'up' | 'right' | 'down' | 'left',
    range: number,
  ): number[] => {
    const out: number[] = [];
    visionTiles(grid, { pos: v(x, y), facing }, range, out);
    return out.sort((a, b) => a - b);
  };

  it('covers its own tile, the line ahead, and widens from distance 2', () => {
    expect(cone(1, 2, 'right', 2)).toEqual(
      [idx(1, 2), idx(2, 2), idx(3, 1), idx(3, 2), idx(3, 3)].sort((a, b) => a - b),
    );
    // Range 3: (4,3) is a wall, so that side lane ends; the other continues.
    expect(cone(1, 2, 'right', 3)).toHaveLength(7);
  });

  it('is blocked by walls on the centre line and per side lane', () => {
    // Facing down from (4,1): (4,3) is a wall, so the cone stops after (4,2).
    expect(cone(4, 1, 'down', 3)).toEqual([idx(4, 1), idx(4, 2)]);
    // Facing right from (2,3): (3,3) open, (4,3) wall: centre stops at distance 1.
    expect(cone(2, 3, 'right', 3)).toEqual([idx(2, 3), idx(3, 3)]);
  });

  it('is blocked by the room edge', () => {
    expect(cone(7, 2, 'right', 3)).toEqual([idx(7, 2)]);
  });

  it('is blocked by doorways', () => {
    const doors = parseGrid(['#######', '#..D..#', '#######']);
    const out: number[] = [];
    visionTiles(doors, { pos: v(1, 1), facing: 'right' }, 3, out);
    expect(out).toEqual([1 * 7 + 1, 1 * 7 + 2]);
  });
});
