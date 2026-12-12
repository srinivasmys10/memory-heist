/**
 * Time-varying hazards: doors and lasers on fixed cycles, guard vision, pressure plates and
 * vents. `HazardMap` precomputes every tick of one hazard period into flat byte arrays, so the
 * simulation, solver and views read hazard state in O(1) with no per-frame allocation.
 *
 * Timing contract (shared with solver.ts and simulation.ts):
 *   - "tick k" is the interval after the k-th tick boundary of the execute phase.
 *   - Moving onto a tile during tick k uses door and laser state at k.
 *   - At each boundary k the player's tile is checked against lasers and guard vision at k.
 */
import { DIRECTIONS, DIR_VECTORS, Tile, inBounds, tileAt, type Grid, type Vec } from './grid';
import { cycleTicks, guardPose, mod, visionTiles, type Guard, type GuardPose } from './guards';
import type { Dynamics } from './solver';

export interface CycleSpec {
  readonly pos: Vec;
  /** Ticks active (door open / laser on), then ticks inactive, repeating. */
  readonly on: number;
  readonly off: number;
  readonly offset: number;
}

export interface PlateLink {
  readonly plate: Vec;
  readonly door: Vec;
}

export interface VentPair {
  readonly a: Vec;
  readonly b: Vec;
}

export interface HazardSet {
  readonly doors: readonly CycleSpec[];
  readonly lasers: readonly CycleSpec[];
  readonly guards: readonly Guard[];
  readonly plates: readonly PlateLink[];
  readonly vents: readonly VentPair[];
}

export const NO_HAZARDS: HazardSet = { doors: [], lasers: [], guards: [], plates: [], vents: [] };

export function cyclePeriod(c: CycleSpec): number {
  return c.on + c.off;
}

export function cycleActive(c: CycleSpec, tick: number): boolean {
  const period = cyclePeriod(c);
  if (period <= 0) return false;
  return mod(tick + c.offset, period) < c.on;
}

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

export function hasHeatHazards(h: HazardSet): boolean {
  return h.guards.length > 0 || h.lasers.length > 0;
}

export class HazardMap {
  readonly grid: Grid;
  readonly hazards: HazardSet;
  /** Hazard state repeats every `period` ticks (capped at the horizon). */
  readonly period: number;
  private readonly cells: number;
  private readonly doorClosedAt: Uint8Array;
  private readonly laserAt: Uint8Array;
  private readonly seenAt: Uint8Array;
  private readonly plateDoorBit: Int8Array;
  private readonly plateBit: Int8Array;
  private readonly ventTo: Int32Array;
  private readonly scratch: number[] = [];

  /** `horizon`: the longest run in ticks; state beyond it is never needed. */
  constructor(grid: Grid, hazards: HazardSet, horizon: number) {
    this.grid = grid;
    this.hazards = hazards;
    const cells = grid.width * grid.height;
    this.cells = cells;
    const cap = Math.max(1, Math.floor(horizon));
    let period = 1;
    const fold = (n: number): void => {
      if (n > 0 && period <= cap) period = (period / gcd(period, n)) * n;
    };
    for (const c of hazards.doors) fold(cyclePeriod(c));
    for (const c of hazards.lasers) fold(cyclePeriod(c));
    for (const g of hazards.guards) fold(cycleTicks(g));
    this.period = Math.min(period, cap);

    this.doorClosedAt = new Uint8Array(this.period * cells);
    this.laserAt = new Uint8Array(this.period * cells);
    this.seenAt = new Uint8Array(this.period * cells);
    const tiles: number[] = [];
    for (let t = 0; t < this.period; t++) {
      const base = t * cells;
      for (const c of hazards.doors)
        if (!cycleActive(c, t)) this.doorClosedAt[base + c.pos.y * grid.width + c.pos.x] = 1;
      for (const c of hazards.lasers)
        if (cycleActive(c, t)) this.laserAt[base + c.pos.y * grid.width + c.pos.x] = 1;
      for (const g of hazards.guards) {
        tiles.length = 0;
        visionTiles(grid, guardPose(g, t), g.vision, tiles);
        for (const i of tiles) this.seenAt[base + i] = 1;
      }
    }

    this.plateDoorBit = new Int8Array(cells).fill(-1);
    this.plateBit = new Int8Array(cells).fill(-1);
    hazards.plates.forEach((p, i) => {
      this.plateDoorBit[p.door.y * grid.width + p.door.x] = i;
      this.plateBit[p.plate.y * grid.width + p.plate.x] = i;
    });
    this.ventTo = new Int32Array(cells).fill(-1);
    for (const v of hazards.vents) {
      this.ventTo[v.a.y * grid.width + v.a.x] = v.b.y * grid.width + v.b.x;
      this.ventTo[v.b.y * grid.width + v.b.x] = v.a.y * grid.width + v.a.x;
    }
  }

  private at(arr: Uint8Array, x: number, y: number, tick: number): boolean {
    if (!inBounds(this.grid, x, y)) return false;
    return arr[mod(tick, this.period) * this.cells + y * this.grid.width + x] === 1;
  }

  /** Cycle door closed at `tick` (plate doors: see plateDoorIndex). */
  doorClosed(x: number, y: number, tick: number): boolean {
    return this.at(this.doorClosedAt, x, y, tick);
  }

  laserOn(x: number, y: number, tick: number): boolean {
    return this.at(this.laserAt, x, y, tick);
  }

  /** Inside any guard's vision cone at `tick`. */
  seen(x: number, y: number, tick: number): boolean {
    return this.at(this.seenAt, x, y, tick);
  }

  /** Index of the plate that unlocks the door at (x, y), or -1. */
  plateDoorIndex(x: number, y: number): number {
    return inBounds(this.grid, x, y) ? (this.plateDoorBit[y * this.grid.width + x] ?? -1) : -1;
  }

  /** Index of the plate at (x, y), or -1. */
  plateIndex(x: number, y: number): number {
    return inBounds(this.grid, x, y) ? (this.plateBit[y * this.grid.width + x] ?? -1) : -1;
  }

  /** The other end of a vent, or null. */
  ventPartner(x: number, y: number): Vec | null {
    if (!inBounds(this.grid, x, y)) return null;
    const to = this.ventTo[y * this.grid.width + x] ?? -1;
    if (to < 0) return null;
    return { x: to % this.grid.width, y: Math.floor(to / this.grid.width) };
  }

  /** Is the tile blocked for entry during `tick`, given which plates have been pressed? */
  entryBlocked(x: number, y: number, tick: number, plateMask: number): boolean {
    if (tileAt(this.grid, x, y) !== Tile.Door) return false;
    const plate = this.plateDoorIndex(x, y);
    if (plate >= 0) return (plateMask & (1 << plate)) === 0;
    return this.doorClosed(x, y, tick);
  }

  guardPoses(tick: number): GuardPose[] {
    return this.hazards.guards.map((g) => guardPose(g, tick));
  }

  /** Manhattan distance to the nearest guard at `tick` (Infinity with no guards). */
  nearestGuardDistance(pos: Vec, tick: number): number {
    let best = Number.POSITIVE_INFINITY;
    for (const g of this.hazards.guards) {
      const p = guardPose(g, tick).pos;
      best = Math.min(best, Math.abs(p.x - pos.x) + Math.abs(p.y - pos.y));
    }
    return best;
  }

  /** Vision tiles of every guard at `tick` (indices; reuses an internal buffer). */
  visionAt(tick: number): readonly number[] {
    const out = this.scratch;
    out.length = 0;
    for (const g of this.hazards.guards) visionTiles(this.grid, guardPose(g, tick), g.vision, out);
    return out;
  }

  /** Solver view of the cycle hazards (plates and vents are handled by the solver itself). */
  dynamics(): Dynamics {
    return {
      period: this.period,
      canStep: (x, y, tick) => !this.doorClosed(x, y, tick) && !this.laserOn(x, y, tick),
      safe: (x, y, tick) => !this.laserOn(x, y, tick) && !this.seen(x, y, tick),
    };
  }
}

/** Static walkable neighbours (used by the generator's corridor and dead-end checks). */
export function openNeighbours(grid: Grid, x: number, y: number): number {
  let n = 0;
  for (const dir of DIRECTIONS) {
    const d = DIR_VECTORS[dir];
    if (tileAt(grid, x + d.x, y + d.y) !== Tile.Wall) n++;
  }
  return n;
}
