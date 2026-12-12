import { describe, expect, it } from 'vitest';
import {
  Tile,
  directionBetween,
  findTiles,
  parseGrid,
  tileAt,
  type Grid,
  type Vec,
} from '../src/logic/grid';
import { distancesFrom, solve, type Dynamics, type Solution } from '../src/logic/solver';

function room(rows: readonly string[]): { grid: Grid; start: Vec; exit: Vec; loot: Vec[] } {
  const grid = parseGrid(rows);
  const start = findTiles(grid, Tile.Start)[0];
  const exit = findTiles(grid, Tile.Exit)[0];
  if (start === undefined || exit === undefined) throw new Error('room needs S and E');
  return { grid, start, exit, loot: findTiles(grid, Tile.Loot) };
}

/** A valid solution: starts at S, each step adjacent or a wait, never on a wall, ends on E with all loot. */
function expectValid(sol: Solution | null, r: ReturnType<typeof room>): void {
  expect(sol).not.toBeNull();
  if (sol === null) return;
  expect(sol.path[0]).toEqual(r.start);
  expect(sol.path[sol.path.length - 1]).toEqual(r.exit);
  expect(sol.path.length).toBe(sol.ticks + 1);
  for (let i = 1; i < sol.path.length; i++) {
    const a = sol.path[i - 1];
    const b = sol.path[i];
    if (a === undefined || b === undefined) throw new Error('gap');
    const waited = a.x === b.x && a.y === b.y;
    expect(waited || directionBetween(a, b) !== null).toBe(true);
    expect(sol.actions[i - 1] === null).toBe(waited);
    expect(tileAt(r.grid, b.x, b.y)).not.toBe(Tile.Wall);
  }
  for (const l of r.loot) expect(sol.path.some((p) => p.x === l.x && p.y === l.y)).toBe(true);
}

describe('solve (static rooms)', () => {
  it('finds the shortest route via the loot', () => {
    const r = room(['#######', '#S...E#', '#.###.#', '#..L..#', '#######']);
    const sol = solve({ ...r, maxTicks: 100 });
    expectValid(sol, r);
    expect(sol?.moves).toBe(8); // down 2, right 2 (loot), right 2, up 2
  });

  it('collects several loot in the best order', () => {
    const r = room(['#########', '#L.....L#', '#.#####.#', '#S.....E#', '#########']);
    const sol = solve({ ...r, maxTicks: 100 });
    expectValid(sol, r);
    expect(sol?.moves).toBe(10); // up 2 (loot), right 6 (loot), down 2
  });

  it('returns null when the loot or exit is walled off', () => {
    expect(solve({ ...room(['#####', '#S#E#', '#####']), maxTicks: 50 })).toBeNull();
    const r = room(['######', '#S.E##', '####L#', '######']);
    expect(solve({ ...r, maxTicks: 50 })).toBeNull();
  });

  it('respects the time limit', () => {
    const r = room(['########', '#S....E#', '########']);
    expect(solve({ ...r, maxTicks: 5 })?.moves).toBe(5);
    expect(solve({ ...r, maxTicks: 4 })).toBeNull();
  });

  it('matches BFS distance when there is no loot', () => {
    const r = room(['#######', '#S.#..#', '#..#.##', '##...E#', '#######']);
    const dist = distancesFrom(r.grid, r.start);
    expect(solve({ ...r, maxTicks: 100 })?.moves).toBe(dist[r.exit.y * r.grid.width + r.exit.x]);
  });
});

describe('solve (time-varying hazards)', () => {
  it('waits for a door that is only open on even ticks', () => {
    const r = room(['#######', '#S.D.E#', '#######']);
    const isDoor = (x: number, y: number): boolean => x === 3 && y === 1;
    const even: Dynamics = {
      period: 2,
      canStep: (x, y, t) => !isDoor(x, y) || t % 2 === 0,
      safe: () => true,
    };
    const sol = solve({ ...r, maxTicks: 20, dynamics: even });
    expectValid(sol, r);
    // The step onto the door happens during tick 1 (odd): one wait first.
    expect(sol?.ticks).toBe(5);
    expect(sol?.moves).toBe(4);
    expect(sol?.actions.filter((a) => a === null)).toHaveLength(1);
    const odd: Dynamics = { ...even, canStep: (x, y, t) => !isDoor(x, y) || t % 2 === 1 };
    const solOdd = solve({ ...r, maxTicks: 20, dynamics: odd });
    expect(solOdd?.ticks).toBe(4); // no wait needed
  });

  it('routes around a tile that is never safe', () => {
    const r = room(['#######', '#S...E#', '#.###.#', '#.....#', '#######']);
    const dynamics: Dynamics = {
      period: 1,
      canStep: () => true,
      safe: (x, y) => !(x === 3 && y === 1),
    };
    const sol = solve({ ...r, maxTicks: 50, dynamics });
    expectValid(sol, r);
    expect(sol?.path.some((p) => p.x === 3 && p.y === 1)).toBe(false);
    expect(sol?.moves).toBe(8);
  });

  it('returns null when the only route is never safe', () => {
    const r = room(['#####', '#S.E#', '#####']);
    const dynamics: Dynamics = { period: 1, canStep: () => true, safe: (x) => x !== 2 };
    expect(solve({ ...r, maxTicks: 50, dynamics })).toBeNull();
  });

  it('times a pass under a laser (needs the laser off for the step and the next boundary)', () => {
    const r = room(['#######', '#S.Z.E#', '#######']);
    const laserAt = (x: number, y: number, t: number, on: number): boolean =>
      x === 3 && y === 1 && t % 4 < on;
    const dyn = (on: number): Dynamics => ({
      period: 4,
      canStep: (x, y, t) => !laserAt(x, y, t, on),
      safe: (x, y, t) => !laserAt(x, y, t, on),
    });
    const sol = solve({ ...r, maxTicks: 30, dynamics: dyn(2) }); // on ticks 0-1, off 2-3
    expectValid(sol, r);
    if (sol === null) return;
    const onLaser = sol.path.findIndex((p) => p.x === 3 && p.y === 1);
    expect(onLaser).toBe(3); // stepped on during tick 2, still off at boundary 3
    expect(sol.ticks).toBe(5);
    // With only one off tick per cycle there is never a safe window.
    expect(solve({ ...r, maxTicks: 30, dynamics: dyn(3) })).toBeNull();
  });

  it('opens a plate-locked door only after the plate', () => {
    const r = room(['#######', '#S.D.E#', '#.#####', '#P#####', '#######']);
    const plates = [{ plate: { x: 1, y: 3 }, door: { x: 3, y: 1 } }];
    const sol = solve({ ...r, maxTicks: 30, plates });
    expectValid(sol, r);
    expect(sol?.moves).toBe(8); // down 2 to the plate, back up 2, then right 4
    expect(
      solve({ ...r, maxTicks: 30, plates: [{ plate: { x: 9, y: 9 }, door: { x: 3, y: 1 } }] }),
    ).toBeNull();
  });

  it('teleports through vents', () => {
    const grid = parseGrid(['#########', '#S.V#V.E#', '#########']);
    const start = { x: 1, y: 1 };
    const exit = { x: 7, y: 1 };
    const sol = solve({
      grid,
      start,
      exit,
      loot: [],
      maxTicks: 30,
      vents: [{ a: { x: 3, y: 1 }, b: { x: 5, y: 1 } }],
    });
    expect(sol?.moves).toBe(4); // right, right (into vent, out at x=5), right, right
    expect(sol?.path).toEqual([start, { x: 2, y: 1 }, { x: 5, y: 1 }, { x: 6, y: 1 }, exit]);
    expect(solve({ grid, start, exit, loot: [], maxTicks: 30 })).toBeNull();
  });
});
