/**
 * Tile grid model. Pure and immutable: generator, solver and simulation (M4) all build on it.
 * Coordinates: x = column (0 = left), y = row (0 = top).
 */

export const Tile = {
  Floor: 0,
  Wall: 1,
  Door: 2,
  Laser: 3,
  Loot: 4,
  Exit: 5,
  Start: 6,
  Plate: 7,
  Vent: 8,
} as const;
export type TileKind = (typeof Tile)[keyof typeof Tile];

export type Direction = 'up' | 'right' | 'down' | 'left';
export const DIRECTIONS: readonly Direction[] = ['up', 'right', 'down', 'left'];

export interface Vec {
  readonly x: number;
  readonly y: number;
}

export const DIR_VECTORS: Readonly<Record<Direction, Vec>> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** Clockwise angle in degrees (up = 0), for facing visuals. */
export const DIR_ANGLES: Readonly<Record<Direction, number>> = {
  up: 0,
  right: 90,
  down: 180,
  left: 270,
};

export interface Grid {
  readonly width: number;
  readonly height: number;
  /** Row-major: index = y * width + x. */
  readonly tiles: readonly TileKind[];
}

export function createGrid(width: number, height: number, fill: TileKind = Tile.Floor): Grid {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Invalid grid size ${width}x${height}`);
  }
  return { width, height, tiles: new Array<TileKind>(width * height).fill(fill) };
}

export function inBounds(grid: Grid, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < grid.width && y < grid.height;
}

/** Out-of-bounds reads as Wall, so the room edge behaves like a wall everywhere. */
export function tileAt(grid: Grid, x: number, y: number): TileKind {
  if (!inBounds(grid, x, y)) return Tile.Wall;
  return grid.tiles[y * grid.width + x] ?? Tile.Wall;
}

/** Returns a new grid with one tile changed. */
export function withTile(grid: Grid, x: number, y: number, kind: TileKind): Grid {
  if (!inBounds(grid, x, y)) throw new Error(`Tile ${x},${y} out of bounds`);
  const tiles = grid.tiles.slice();
  tiles[y * grid.width + x] = kind;
  return { width: grid.width, height: grid.height, tiles };
}

/** Static walkability. Door states and laser cycles are layered on top by hazards.ts (M5). */
export function isWalkable(kind: TileKind): boolean {
  return kind !== Tile.Wall;
}

export function findTiles(grid: Grid, kind: TileKind): Vec[] {
  const found: Vec[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (tileAt(grid, x, y) === kind) found.push({ x, y });
    }
  }
  return found;
}

export function stepFrom(pos: Vec, dir: Direction): Vec {
  const d = DIR_VECTORS[dir];
  return { x: pos.x + d.x, y: pos.y + d.y };
}

export type MoveOutcome =
  | { readonly kind: 'moved'; readonly to: Vec }
  | { readonly kind: 'blocked'; readonly reason: 'wall' | 'edge'; readonly at: Vec };

/** One-tile move. Never moves into walls or off the grid. */
export function tryMove(grid: Grid, from: Vec, dir: Direction): MoveOutcome {
  const to = stepFrom(from, dir);
  if (!inBounds(grid, to.x, to.y)) return { kind: 'blocked', reason: 'edge', at: to };
  if (!isWalkable(tileAt(grid, to.x, to.y))) return { kind: 'blocked', reason: 'wall', at: to };
  return { kind: 'moved', to };
}

/** Direction from one tile to an orthogonally adjacent tile, else null. */
export function directionBetween(from: Vec, to: Vec): Direction | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
  if (dx === 1) return 'right';
  if (dx === -1) return 'left';
  return dy === 1 ? 'down' : 'up';
}

/** 4-neighbour flood fill over statically walkable tiles. reached[y * width + x]. */
export function reachableFrom(grid: Grid, start: Vec): boolean[] {
  const reached = new Array<boolean>(grid.width * grid.height).fill(false);
  if (!isWalkable(tileAt(grid, start.x, start.y))) return reached;
  const queue: number[] = [start.y * grid.width + start.x];
  reached[start.y * grid.width + start.x] = true;
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head] ?? 0;
    const x = index % grid.width;
    const y = Math.floor(index / grid.width);
    for (const dir of DIRECTIONS) {
      const d = DIR_VECTORS[dir];
      const nx = x + d.x;
      const ny = y + d.y;
      if (!inBounds(grid, nx, ny)) continue;
      const next = ny * grid.width + nx;
      if (reached[next] === true || !isWalkable(tileAt(grid, nx, ny))) continue;
      reached[next] = true;
      queue.push(next);
    }
  }
  return reached;
}

/**
 * Corridor direction at (x, y): 'horizontal' when walls are above and below (the corridor runs
 * left-right), 'vertical' when walls are left and right, otherwise null. Doors and lasers sit
 * in corridors and span across them.
 */
export function corridorAxis(grid: Grid, x: number, y: number): 'horizontal' | 'vertical' | null {
  const wall = (dx: number, dy: number): boolean => tileAt(grid, x + dx, y + dy) === Tile.Wall;
  if (wall(0, -1) && wall(0, 1) && !wall(-1, 0) && !wall(1, 0)) return 'horizontal';
  if (wall(-1, 0) && wall(1, 0) && !wall(0, -1) && !wall(0, 1)) return 'vertical';
  return null;
}

// ---------------------------------------------------------------- text form (tests, rooms)

export const TILE_CHARS: Readonly<Record<string, TileKind>> = {
  '.': Tile.Floor,
  '#': Tile.Wall,
  D: Tile.Door,
  Z: Tile.Laser,
  L: Tile.Loot,
  E: Tile.Exit,
  S: Tile.Start,
  P: Tile.Plate,
  V: Tile.Vent,
};

const CHAR_OF: Readonly<Record<TileKind, string>> = {
  [Tile.Floor]: '.',
  [Tile.Wall]: '#',
  [Tile.Door]: 'D',
  [Tile.Laser]: 'Z',
  [Tile.Loot]: 'L',
  [Tile.Exit]: 'E',
  [Tile.Start]: 'S',
  [Tile.Plate]: 'P',
  [Tile.Vent]: 'V',
};

/** Parses rows like "#S..#" (see TILE_CHARS). Throws on ragged rows or unknown characters. */
export function parseGrid(rows: readonly string[]): Grid {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  const grid = createGrid(width, height);
  const tiles: TileKind[] = [];
  rows.forEach((row, y) => {
    if (row.length !== width)
      throw new Error(`Row ${y} has length ${row.length}, expected ${width}`);
    for (const ch of row) {
      const kind = TILE_CHARS[ch];
      if (kind === undefined) throw new Error(`Unknown tile character "${ch}" in row ${y}`);
      tiles.push(kind);
    }
  });
  return { width: grid.width, height: grid.height, tiles };
}

export function gridToRows(grid: Grid): string[] {
  const rows: string[] = [];
  for (let y = 0; y < grid.height; y++) {
    let row = '';
    for (let x = 0; x < grid.width; x++) row += CHAR_OF[tileAt(grid, x, y)];
    rows.push(row);
  }
  return rows;
}
