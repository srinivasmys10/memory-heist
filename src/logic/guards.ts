/**
 * Guards: deterministic patrols. A guard walks a fixed path out and back (ping-pong) forever,
 * `speed` tiles per tick, starting `offset` steps into its loop. Its position at any tick is a
 * pure function, so the solver, the simulation and the glimpse preview all agree exactly.
 */
import {
  DIR_VECTORS,
  Tile,
  directionBetween,
  inBounds,
  tileAt,
  type Direction,
  type Grid,
  type Vec,
} from './grid';

export interface Guard {
  /** 'A'..'D': shown on the token, so guards are never told apart by colour alone. */
  readonly id: string;
  /** One-way patrol path, consecutive tiles adjacent, at least 2 tiles. */
  readonly path: readonly Vec[];
  /** Closed loop actually walked: path out, then back (ends not repeated). */
  readonly route: readonly Vec[];
  readonly speed: number;
  readonly offset: number;
  /** Vision cone length in tiles. */
  readonly vision: number;
}

export interface GuardPose {
  readonly pos: Vec;
  readonly facing: Direction;
}

export const GUARD_IDS = ['A', 'B', 'C', 'D'] as const;

export function mod(value: number, n: number): number {
  return ((value % n) + n) % n;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/** Path a..b becomes the loop a..b..(back to just after a). */
export function pingPong(path: readonly Vec[]): Vec[] {
  if (path.length < 2) throw new Error('A patrol path needs at least 2 tiles');
  return [...path, ...path.slice(1, -1).reverse()];
}

export function makeGuard(
  id: string,
  path: readonly Vec[],
  speed: number,
  offset: number,
  vision: number,
): Guard {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    if (a === undefined || b === undefined || directionBetween(a, b) === null) {
      throw new Error(`Guard ${id}: path tiles ${i - 1} and ${i} are not adjacent`);
    }
  }
  if (!Number.isInteger(speed) || speed < 1)
    throw new Error(`Guard ${id}: speed must be a whole number >= 1`);
  const route = pingPong(path);
  return {
    id,
    path: path.slice(),
    route,
    speed,
    offset: mod(Math.floor(offset), route.length),
    vision,
  };
}

/** Ticks before the guard's pose repeats. */
export function cycleTicks(guard: Guard): number {
  const n = guard.route.length;
  return n / gcd(n, guard.speed);
}

export function guardPose(guard: Guard, tick: number): GuardPose {
  const n = guard.route.length;
  const i = mod(guard.offset + tick * guard.speed, n);
  const pos = guard.route[i];
  const next = guard.route[(i + 1) % n];
  if (pos === undefined || next === undefined)
    throw new Error(`Guard ${guard.id} has an empty route`);
  return { pos, facing: directionBetween(pos, next) ?? 'up' };
}

/** Ticks within one cycle at which the guard stands on route[index] (for glimpse labels). */
export function ticksAtRouteIndex(guard: Guard, index: number): number[] {
  const n = guard.route.length;
  const ticks: number[] = [];
  const cycle = cycleTicks(guard);
  for (let t = 0; t < cycle; t++)
    if (mod(guard.offset + t * guard.speed, n) === index) ticks.push(t);
  return ticks;
}

/** Tiles guards may patrol: plain floor and loot (never doors, lasers, plates, vents, start, exit). */
export function guardWalkable(grid: Grid, x: number, y: number): boolean {
  const kind = tileAt(grid, x, y);
  return kind === Tile.Floor || kind === Tile.Loot;
}

/** Guards cannot see through walls or doorways (open or closed), so sight never depends on time. */
export function blocksSight(grid: Grid, x: number, y: number): boolean {
  const kind = tileAt(grid, x, y);
  return kind === Tile.Wall || kind === Tile.Door;
}

/**
 * Vision cone: the guard's own tile, then `range` tiles straight ahead, widening to one tile
 * either side from distance 2. Sight stops at the first blocking tile on the centre line; each
 * side lane stops at its first blocking tile. Pushes tile indices (y * width + x) into `out`.
 */
export function visionTiles(grid: Grid, pose: GuardPose, range: number, out: number[]): void {
  const w = grid.width;
  const { pos, facing } = pose;
  out.push(pos.y * w + pos.x);
  const f = DIR_VECTORS[facing];
  const sx = -f.y;
  const sy = f.x;
  let left = true;
  let right = true;
  for (let d = 1; d <= range; d++) {
    const cx = pos.x + f.x * d;
    const cy = pos.y + f.y * d;
    if (!inBounds(grid, cx, cy) || blocksSight(grid, cx, cy)) return;
    out.push(cy * w + cx);
    if (d < 2) continue;
    if (left) {
      const lx = cx + sx;
      const ly = cy + sy;
      if (inBounds(grid, lx, ly) && !blocksSight(grid, lx, ly)) out.push(ly * w + lx);
      else left = false;
    }
    if (right) {
      const rx = cx - sx;
      const ry = cy - sy;
      if (inBounds(grid, rx, ry) && !blocksSight(grid, rx, ry)) out.push(ry * w + rx);
      else right = false;
    }
  }
}
