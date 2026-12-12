/**
 * Heist solver: breadth-first search over (position, collected loot + pressed plates, tick).
 * It proves a heist has at least one zero-Heat route within the time limit.
 *
 * Model: one action per tick, either wait or step to a neighbour. The player may move faster
 * than one tile per tick in play, so a route found here is always achievable (conservative).
 * Timing (see hazards.ts): a step during tick t needs `canStep(target, t)` (door open, laser
 * off); the tile reached must be `safe(tile, t + 1)` at the next boundary, waiting included.
 * Hazards repeat every `period` ticks, so states are merged by tick % period: the first visit
 * of a state is its earliest arrival, which dominates later visits in the same phase.
 */
import {
  DIRECTIONS,
  DIR_VECTORS,
  inBounds,
  isWalkable,
  tileAt,
  type Direction,
  type Grid,
  type Vec,
} from './grid';

export interface Dynamics {
  /** All hazard states repeat with this period (ticks). 1 = static room. */
  readonly period: number;
  /** May the player step onto (x, y) during tick `tick`? (door open, laser off) */
  canStep(x: number, y: number, tick: number): boolean;
  /** Is standing on (x, y) at boundary `tick` Heat-free? (lasers, guard vision) */
  safe(x: number, y: number, tick: number): boolean;
}

export const STATIC_DYNAMICS: Dynamics = {
  period: 1,
  canStep: () => true,
  safe: () => true,
};

export interface SolveInput {
  readonly grid: Grid;
  readonly start: Vec;
  readonly exit: Vec;
  /** Must all be collected (any order) before the exit counts. */
  readonly loot: readonly Vec[];
  /** Give up beyond this many ticks (the execute time limit in ticks). */
  readonly maxTicks: number;
  readonly dynamics?: Dynamics;
  /** Doors that stay shut until their plate has been stepped on. */
  readonly plates?: readonly { readonly plate: Vec; readonly door: Vec }[];
  /** Stepping onto one end of a vent puts the player on the other end. */
  readonly vents?: readonly { readonly a: Vec; readonly b: Vec }[];
}

export interface Solution {
  /** Ticks used (moves + waits). */
  readonly ticks: number;
  readonly moves: number;
  /** path[t] = position at the end of tick t; path[0] = start. */
  readonly path: readonly Vec[];
  /** actions[t] = the step taken during tick t, or null for a wait. length === ticks. */
  readonly actions: readonly (Direction | null)[];
}

/** Loot + plates share one bitmask. */
export const MAX_SOLVER_BITS = 5;

export function solve(input: SolveInput): Solution | null {
  const { grid, start, exit, loot, maxTicks } = input;
  const dyn = input.dynamics ?? STATIC_DYNAMICS;
  const plates = input.plates ?? [];
  const vents = input.vents ?? [];
  const bits = loot.length + plates.length;
  if (bits > MAX_SOLVER_BITS)
    throw new Error(`Solver supports at most ${MAX_SOLVER_BITS} loot + plates`);
  if (!isWalkable(tileAt(grid, start.x, start.y))) return null;

  const w = grid.width;
  const cells = w * grid.height;
  const period = Math.max(1, Math.floor(dyn.period));
  const masks = 1 << bits;
  const lootFull = (1 << loot.length) - 1;

  const bitAt = new Int8Array(cells).fill(-1);
  loot.forEach((p, i) => {
    if (inBounds(grid, p.x, p.y)) bitAt[p.y * w + p.x] = i;
  });
  const lockBit = new Int8Array(cells).fill(-1);
  plates.forEach((p, i) => {
    if (inBounds(grid, p.plate.x, p.plate.y)) bitAt[p.plate.y * w + p.plate.x] = loot.length + i;
    if (inBounds(grid, p.door.x, p.door.y)) lockBit[p.door.y * w + p.door.x] = loot.length + i;
  });
  const ventTo = new Int32Array(cells).fill(-1);
  for (const v of vents) {
    ventTo[v.a.y * w + v.a.x] = v.b.y * w + v.b.x;
    ventTo[v.b.y * w + v.b.x] = v.a.y * w + v.a.x;
  }

  const visited = new Uint8Array(cells * masks * period);
  const keyOf = (cell: number, mask: number, t: number): number =>
    (mask * cells + cell) * period + (t % period);

  // Growable BFS queue (struct of arrays). Parents point back into it for path recovery.
  let cap = 1024;
  let qCell = new Int32Array(cap);
  let qMask = new Uint8Array(cap);
  let qT = new Int32Array(cap);
  let qParent = new Int32Array(cap);
  let qAction = new Int8Array(cap);
  let tail = 0;
  const push = (cell: number, mask: number, t: number, parent: number, action: number): void => {
    if (tail === cap) {
      cap *= 2;
      const grow = <T extends Int32Array | Uint8Array | Int8Array>(
        a: T,
        make: (n: number) => T,
      ): T => {
        const next = make(cap);
        next.set(a);
        return next;
      };
      qCell = grow(qCell, (n) => new Int32Array(n));
      qMask = grow(qMask, (n) => new Uint8Array(n));
      qT = grow(qT, (n) => new Int32Array(n));
      qParent = grow(qParent, (n) => new Int32Array(n));
      qAction = grow(qAction, (n) => new Int8Array(n));
    }
    qCell[tail] = cell;
    qMask[tail] = mask;
    qT[tail] = t;
    qParent[tail] = parent;
    qAction[tail] = action;
    tail++;
  };

  const startCell = start.y * w + start.x;
  const startBit = bitAt[startCell] ?? -1;
  const startMask = startBit >= 0 ? 1 << startBit : 0;
  const exitCell = exit.y * w + exit.x;
  visited[keyOf(startCell, startMask, 0)] = 1;
  push(startCell, startMask, 0, -1, -1);

  for (let head = 0; head < tail; head++) {
    const cell = qCell[head] ?? 0;
    const mask = qMask[head] ?? 0;
    const t = qT[head] ?? 0;
    if (cell === exitCell && (mask & lootFull) === lootFull)
      return buildSolution(head, w, qCell, qT, qParent, qAction);
    if (t >= maxTicks) continue;
    const nt = t + 1;
    const x = cell % w;
    const y = (cell - x) / w;

    if (dyn.safe(x, y, nt)) {
      const key = keyOf(cell, mask, nt);
      if (visited[key] === 0) {
        visited[key] = 1;
        push(cell, mask, nt, head, -1);
      }
    }
    for (let d = 0; d < DIRECTIONS.length; d++) {
      const dir = DIRECTIONS[d];
      if (dir === undefined) continue;
      const v = DIR_VECTORS[dir];
      const nx = x + v.x;
      const ny = y + v.y;
      if (!inBounds(grid, nx, ny) || !isWalkable(tileAt(grid, nx, ny))) continue;
      let ncell = ny * w + nx;
      const lock = lockBit[ncell] ?? -1;
      if (lock >= 0 && (mask & (1 << lock)) === 0) continue;
      if (!dyn.canStep(nx, ny, t)) continue;
      const partner = ventTo[ncell] ?? -1;
      if (partner >= 0) ncell = partner;
      const lx = ncell % w;
      const ly = (ncell - lx) / w;
      if (!dyn.safe(lx, ly, nt)) continue;
      const b = bitAt[ncell] ?? -1;
      const nmask = b >= 0 ? mask | (1 << b) : mask;
      const key = keyOf(ncell, nmask, nt);
      if (visited[key] !== 0) continue;
      visited[key] = 1;
      push(ncell, nmask, nt, head, d);
    }
  }
  return null;
}

function buildSolution(
  end: number,
  w: number,
  qCell: Int32Array,
  qT: Int32Array,
  qParent: Int32Array,
  qAction: Int8Array,
): Solution {
  const path: Vec[] = [];
  const actions: (Direction | null)[] = [];
  for (let i = end; i >= 0; i = qParent[i] ?? -1) {
    const cell = qCell[i] ?? 0;
    path.push({ x: cell % w, y: Math.floor(cell / w) });
    if ((qParent[i] ?? -1) >= 0) {
      const a = qAction[i] ?? -1;
      actions.push(a >= 0 ? (DIRECTIONS[a] ?? null) : null);
    }
  }
  path.reverse();
  actions.reverse();
  const moves = actions.filter((a) => a !== null).length;
  return { ticks: qT[end] ?? 0, moves, path, actions };
}

/** BFS distances over statically walkable tiles (-1 = unreachable). distances[y * w + x]. */
export function distancesFrom(
  grid: Grid,
  from: Vec,
  walkable: (x: number, y: number) => boolean = (x, y) => isWalkable(tileAt(grid, x, y)),
): Int32Array {
  const w = grid.width;
  const dist = new Int32Array(w * grid.height).fill(-1);
  if (!walkable(from.x, from.y)) return dist;
  const queue = new Int32Array(w * grid.height);
  let tail = 0;
  dist[from.y * w + from.x] = 0;
  queue[tail++] = from.y * w + from.x;
  for (let head = 0; head < tail; head++) {
    const index = queue[head] ?? 0;
    const x = index % w;
    const y = (index - x) / w;
    const base = dist[index] ?? 0;
    for (const dir of DIRECTIONS) {
      const d = DIR_VECTORS[dir];
      const nx = x + d.x;
      const ny = y + d.y;
      if (!inBounds(grid, nx, ny) || !walkable(nx, ny)) continue;
      const next = ny * w + nx;
      if (dist[next] !== -1) continue;
      dist[next] = base + 1;
      queue[tail++] = next;
    }
  }
  return dist;
}

/** Shortest path between two tiles over `walkable` (inclusive), or null. */
export function shortestPath(
  grid: Grid,
  from: Vec,
  to: Vec,
  walkable: (x: number, y: number) => boolean,
): Vec[] | null {
  const dist = distancesFrom(grid, to, walkable);
  const w = grid.width;
  if ((dist[from.y * w + from.x] ?? -1) < 0) return null;
  const path: Vec[] = [from];
  let cur = from;
  while (cur.x !== to.x || cur.y !== to.y) {
    const here = dist[cur.y * w + cur.x] ?? 0;
    let next: Vec | null = null;
    for (const dir of DIRECTIONS) {
      const d = DIR_VECTORS[dir];
      const nx = cur.x + d.x;
      const ny = cur.y + d.y;
      if (inBounds(grid, nx, ny) && dist[ny * w + nx] === here - 1) {
        next = { x: nx, y: ny };
        break;
      }
    }
    if (next === null) return null;
    path.push(next);
    cur = next;
  }
  return path;
}
