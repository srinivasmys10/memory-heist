import { describe, expect, it } from 'vitest';
import {
  Tile,
  createGrid,
  directionBetween,
  findTiles,
  gridToRows,
  parseGrid,
  reachableFrom,
  tileAt,
  tryMove,
  withTile,
} from '../src/logic/grid';

const ROOM = ['#####', '#S.Z#', '#.#.#', '#L.E#', '#####'];

describe('parseGrid / gridToRows', () => {
  it('round-trips', () => {
    expect(gridToRows(parseGrid(ROOM))).toEqual(ROOM);
  });

  it('maps characters to tile kinds', () => {
    const grid = parseGrid(ROOM);
    expect(grid.width).toBe(5);
    expect(grid.height).toBe(5);
    expect(tileAt(grid, 1, 1)).toBe(Tile.Start);
    expect(tileAt(grid, 3, 1)).toBe(Tile.Laser);
    expect(tileAt(grid, 2, 2)).toBe(Tile.Wall);
    expect(tileAt(grid, 1, 3)).toBe(Tile.Loot);
  });

  it('rejects ragged rows and unknown characters', () => {
    expect(() => parseGrid(['###', '##'])).toThrow(/length/);
    expect(() => parseGrid(['#?#'])).toThrow(/Unknown/);
    expect(() => parseGrid([])).toThrow();
  });
});

describe('grid basics', () => {
  it('treats out of bounds as wall', () => {
    const grid = createGrid(3, 3);
    expect(tileAt(grid, -1, 0)).toBe(Tile.Wall);
    expect(tileAt(grid, 3, 1)).toBe(Tile.Wall);
    expect(tileAt(grid, 1, 1)).toBe(Tile.Floor);
  });

  it('withTile returns a new grid and leaves the original untouched', () => {
    const grid = createGrid(3, 3);
    const next = withTile(grid, 1, 1, Tile.Wall);
    expect(tileAt(next, 1, 1)).toBe(Tile.Wall);
    expect(tileAt(grid, 1, 1)).toBe(Tile.Floor);
  });

  it('finds tiles in row-major order', () => {
    const grid = parseGrid(['L.L', '...', '..L']);
    expect(findTiles(grid, Tile.Loot)).toEqual([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
    ]);
  });
});

describe('tryMove', () => {
  const grid = parseGrid(ROOM);

  it('moves onto floor and special tiles', () => {
    expect(tryMove(grid, { x: 1, y: 1 }, 'right')).toEqual({ kind: 'moved', to: { x: 2, y: 1 } });
    expect(tryMove(grid, { x: 2, y: 1 }, 'right')).toEqual({ kind: 'moved', to: { x: 3, y: 1 } });
  });

  it('is blocked by walls', () => {
    expect(tryMove(grid, { x: 1, y: 1 }, 'up')).toEqual({
      kind: 'blocked',
      reason: 'wall',
      at: { x: 1, y: 0 },
    });
  });

  it('is blocked by the grid edge', () => {
    const open = createGrid(2, 2);
    expect(tryMove(open, { x: 0, y: 0 }, 'left')).toMatchObject({
      kind: 'blocked',
      reason: 'edge',
    });
  });
});

describe('directionBetween', () => {
  it('returns the direction for adjacent tiles only', () => {
    const from = { x: 2, y: 2 };
    expect(directionBetween(from, { x: 2, y: 1 })).toBe('up');
    expect(directionBetween(from, { x: 3, y: 2 })).toBe('right');
    expect(directionBetween(from, { x: 2, y: 3 })).toBe('down');
    expect(directionBetween(from, { x: 1, y: 2 })).toBe('left');
    expect(directionBetween(from, { x: 3, y: 3 })).toBeNull();
    expect(directionBetween(from, { x: 2, y: 2 })).toBeNull();
    expect(directionBetween(from, { x: 4, y: 2 })).toBeNull();
  });
});

describe('reachableFrom', () => {
  it('floods walkable tiles and stops at walls', () => {
    const grid = parseGrid(['S.#.', '..#.', '####', '...E']);
    const reached = reachableFrom(grid, { x: 0, y: 0 });
    expect(reached.filter(Boolean)).toHaveLength(4);
    expect(reached[3 * 4 + 3]).toBe(false);
  });
});
