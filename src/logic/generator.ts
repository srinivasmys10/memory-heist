/**
 * Seeded heist generator. A heist is fully defined by (seed, tier): same inputs, same heist.
 *
 * 1. Carve a maze on the odd cells (iterative recursive backtracker), so every floor tile is
 *    connected.
 * 2. Knock out some inner walls (tier loopChance) for loops, i.e. alternative routes.
 * 3. Carve a few open 3x3 rooms.
 * 4. Place start (outer ring), exit (far from start) and loot.
 * 5. Verify the static route length is inside the tier's pathRange.
 * 6. Add hazards: doors and lasers on corridor tiles, pressure plates (linked door), vent pairs,
 *    then guards patrolling floor tiles away from the start.
 * 7. Verify with the solver: there must be a zero-Heat route within the time limit (hazards
 *    may lengthen it by up to HEIST_RULES.pathSlack moves). Otherwise reject and retry
 *    (hazards, then placement, then a fresh layout), all from one PRNG stream: deterministic.
 */
import { HEIST_RULES, tierConfig, type TierConfig } from '../config/tiers';
import { GUARD_IDS, guardWalkable, makeGuard, type Guard } from './guards';
import {
  Tile,
  corridorAxis,
  createGrid,
  inBounds,
  tileAt,
  type Grid,
  type TileKind,
  type Vec,
} from './grid';
import {
  HazardMap,
  NO_HAZARDS,
  openNeighbours,
  type CycleSpec,
  type HazardSet,
  type PlateLink,
  type VentPair,
} from './hazards';
import { heistRng, normalizeSeed, pick, randInt, shuffle, type Rng } from './rng';
import { distancesFrom, shortestPath, solve, type Solution } from './solver';

/**
 * Bump whenever generation changes for the same (seed, tier). Saved in-progress heists from a
 * different version are dropped (their input log would replay into a different room).
 */
export const GENERATOR_VERSION = 1;

export interface Heist {
  readonly seed: string;
  readonly tier: number;
  readonly config: TierConfig;
  readonly grid: Grid;
  readonly start: Vec;
  readonly exit: Vec;
  readonly loot: readonly Vec[];
  readonly hazards: HazardSet;
  /** Longest possible execute phase in ticks (+ margin); hazard state is precomputed to here. */
  readonly horizon: number;
  /** Shortest zero-Heat route (one action per tick). Used for the post-heist reveal (M6). */
  readonly optimal: Solution;
  /** Layouts and placements tried before one was accepted (diagnostics). */
  readonly attempts: number;
}

export class GenerationError extends Error {
  constructor(seed: string, tier: number) {
    super(`Could not generate a solvable heist for seed "${seed}", tier ${tier}`);
    this.name = 'GenerationError';
  }
}

const STEPS: readonly Vec[] = [
  { x: 0, y: -2 },
  { x: 2, y: 0 },
  { x: 0, y: 2 },
  { x: -2, y: 0 },
];

function carveMaze(rng: Rng, size: number): TileKind[] {
  const tiles = new Array<TileKind>(size * size).fill(Tile.Wall);
  const open = (x: number, y: number): void => {
    tiles[y * size + x] = Tile.Floor;
  };
  const isOpen = (x: number, y: number): boolean => tiles[y * size + x] === Tile.Floor;
  const cells = (size - 1) / 2;
  const sx = 1 + 2 * randInt(rng, 0, cells - 1);
  const sy = 1 + 2 * randInt(rng, 0, cells - 1);
  open(sx, sy);
  const stack: Vec[] = [{ x: sx, y: sy }];
  const order = STEPS.slice();
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    if (cur === undefined) break;
    shuffle(rng, order);
    let moved = false;
    for (const step of order) {
      const nx = cur.x + step.x;
      const ny = cur.y + step.y;
      if (nx < 1 || ny < 1 || nx > size - 2 || ny > size - 2 || isOpen(nx, ny)) continue;
      open(cur.x + step.x / 2, cur.y + step.y / 2);
      open(nx, ny);
      stack.push({ x: nx, y: ny });
      moved = true;
      break;
    }
    if (!moved) stack.pop();
  }
  return tiles;
}

function addLoops(rng: Rng, tiles: TileKind[], size: number, chance: number): void {
  const floor = (x: number, y: number): boolean => tiles[y * size + x] === Tile.Floor;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      if (tiles[y * size + x] !== Tile.Wall || (x + y) % 2 === 0) continue;
      const horizontal = x % 2 === 0 && floor(x - 1, y) && floor(x + 1, y);
      const vertical = y % 2 === 0 && floor(x, y - 1) && floor(x, y + 1);
      if ((horizontal || vertical) && rng() < chance) tiles[y * size + x] = Tile.Floor;
    }
  }
}

function addRooms(rng: Rng, tiles: TileKind[], size: number, count: number): void {
  const slots = (size - 3) / 2; // odd top-left positions 1, 3, ... size - 4
  for (let r = 0; r < count; r++) {
    const x0 = 1 + 2 * randInt(rng, 0, slots - 1);
    const y0 = 1 + 2 * randInt(rng, 0, slots - 1);
    for (let y = y0; y < y0 + 3; y++) {
      for (let x = x0; x < x0 + 3; x++) tiles[y * size + x] = Tile.Floor;
    }
  }
}

function floorTiles(tiles: readonly TileKind[], size: number): Vec[] {
  const out: Vec[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (tiles[y * size + x] === Tile.Floor) out.push({ x, y });
  }
  return out;
}

const same = (a: Vec, b: Vec): boolean => a.x === b.x && a.y === b.y;

interface Placement {
  readonly start: Vec;
  readonly exit: Vec;
  readonly loot: readonly Vec[];
}

function tryPlacement(
  rng: Rng,
  grid: Grid,
  floors: readonly Vec[],
  config: TierConfig,
): Placement | null {
  const size = grid.width;
  const ring = floors.filter((p) => p.x === 1 || p.y === 1 || p.x === size - 2 || p.y === size - 2);
  const start = pick(rng, ring.length > 0 ? ring : floors);
  const fromStart = distancesFrom(grid, start);
  const far = Math.max(3, Math.floor(config.pathRange[0] / 2));
  const dist = (d: Int32Array, p: Vec): number => d[p.y * size + p.x] ?? -1;

  const exits = floors.filter((p) => dist(fromStart, p) >= far);
  if (exits.length === 0) return null;
  const exit = pick(rng, exits);
  const fromExit = distancesFrom(grid, exit);

  const loot: Vec[] = [];
  const lootPool = floors.filter(
    (p) => !same(p, start) && !same(p, exit) && dist(fromStart, p) >= 3 && dist(fromExit, p) >= 2,
  );
  shuffle(rng, lootPool);
  for (const p of lootPool) {
    if (loot.length >= config.lootCount) break;
    // Spread multiple loot out so each one is its own thing to remember.
    if (loot.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < 3)) continue;
    loot.push(p);
  }
  if (loot.length < config.lootCount) return null;
  return { start, exit, loot };
}

const keyOf = (grid: Grid, p: Vec): number => p.y * grid.width + p.x;

function setTile(tiles: TileKind[], grid: Grid, p: Vec, kind: TileKind): void {
  tiles[keyOf(grid, p)] = kind;
}

/** Picks up to `count` tiles from `pool`, keeping them at least `gap` apart (Manhattan). */
function spread(rng: Rng, pool: readonly Vec[], count: number, gap: number, taken: Vec[]): Vec[] {
  const out: Vec[] = [];
  for (const p of shuffle(rng, pool.slice())) {
    if (out.length >= count) break;
    if (taken.some((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) < gap)) continue;
    out.push(p);
    taken.push(p);
  }
  return out;
}

function cycle(rng: Rng, pos: Vec, spec: readonly [number, number]): CycleSpec {
  const [on, off] = spec;
  return { pos, on, off, offset: randInt(rng, 0, on + off - 1) };
}

function guardPath(rng: Rng, grid: Grid, from: Vec): Vec[] | null {
  const walk = (x: number, y: number): boolean => guardWalkable(grid, x, y);
  const dist = distancesFrom(grid, from, walk);
  const [minLen, maxLen] = HEIST_RULES.guardPathRange;
  const targets: Vec[] = [];
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const d = dist[y * grid.width + x] ?? -1;
      if (d >= minLen - 1 && d <= maxLen - 1) targets.push({ x, y });
    }
  }
  if (targets.length === 0) return null;
  return shortestPath(grid, from, pick(rng, targets), walk);
}

interface HazardResult {
  readonly grid: Grid;
  readonly hazards: HazardSet;
}

function placeHazards(
  rng: Rng,
  grid: Grid,
  placement: Placement,
  config: TierConfig,
): HazardResult | null {
  const plateCount = Math.min(config.plateCount, HEIST_RULES.maxPlates);
  const ventPairs = Math.min(config.ventPairs, HEIST_RULES.maxVentPairs);
  if (config.doorCount + config.laserCount + plateCount + ventPairs + config.guardCount === 0) {
    return { grid, hazards: NO_HAZARDS };
  }
  const fromStart = distancesFrom(grid, placement.start);
  const dist = (p: Vec): number => fromStart[keyOf(grid, p)] ?? -1;
  const floors: Vec[] = [];
  for (let y = 1; y < grid.height - 1; y++) {
    for (let x = 1; x < grid.width - 1; x++)
      if (tileAt(grid, x, y) === Tile.Floor) floors.push({ x, y });
  }
  const corridors = floors.filter((p) => corridorAxis(grid, p.x, p.y) !== null && dist(p) >= 2);
  // Hazards keep 2 tiles apart, and away from start/exit/loot.
  const taken: Vec[] = [placement.start, placement.exit, ...placement.loot];
  const tiles = grid.tiles.slice();

  const doorTiles = spread(rng, corridors, config.doorCount, 2, taken);
  const laserTiles = spread(rng, corridors, config.laserCount, 2, taken);
  if (doorTiles.length < config.doorCount || laserTiles.length < config.laserCount) return null;
  const doors = doorTiles.map((p) => cycle(rng, p, config.doorCycle));
  const lasers = laserTiles.map((p) => cycle(rng, p, config.laserCycle));
  for (const p of doorTiles) setTile(tiles, grid, p, Tile.Door);
  for (const p of laserTiles) setTile(tiles, grid, p, Tile.Laser);

  const plates: PlateLink[] = [];
  for (let i = 0; i < plateCount; i++) {
    const [door] = spread(rng, corridors, 1, 2, taken);
    const [plate] = spread(
      rng,
      floors.filter((p) => dist(p) >= 2 && corridorAxis(grid, p.x, p.y) === null),
      1,
      2,
      taken,
    );
    if (door === undefined || plate === undefined) return null;
    plates.push({ plate, door });
    setTile(tiles, grid, door, Tile.Door);
    setTile(tiles, grid, plate, Tile.Plate);
  }

  const vents: VentPair[] = [];
  const deadEnds = floors.filter((p) => openNeighbours(grid, p.x, p.y) === 1 && dist(p) >= 2);
  for (let i = 0; i < ventPairs; i++) {
    const pool = deadEnds.length >= 2 ? deadEnds : floors;
    const [a] = spread(rng, pool, 1, 2, taken);
    if (a === undefined) return null;
    const far = pool.filter(
      (p) => Math.abs(p.x - a.x) + Math.abs(p.y - a.y) >= Math.floor(grid.width / 2),
    );
    const [b] = spread(rng, far, 1, 2, taken);
    if (b === undefined) return null;
    vents.push({ a, b });
    setTile(tiles, grid, a, Tile.Vent);
    setTile(tiles, grid, b, Tile.Vent);
  }

  const stamped: Grid = { width: grid.width, height: grid.height, tiles };
  const guards: Guard[] = [];
  const starts = floors.filter(
    (p) => dist(p) >= HEIST_RULES.guardStartDistance && guardWalkable(stamped, p.x, p.y),
  );
  shuffle(rng, starts);
  for (let i = 0; i < config.guardCount; i++) {
    const from = starts[i];
    if (from === undefined) return null;
    const path = guardPath(rng, stamped, from);
    if (path === null || path.length < 2) return null;
    const id = GUARD_IDS[i] ?? String(i + 1);
    const route = path.length * 2 - 2;
    guards.push(
      makeGuard(id, path, config.guardSpeed, randInt(rng, 0, route - 1), config.guardVision),
    );
  }
  return { grid: stamped, hazards: { doors, lasers, guards, plates, vents } };
}

function stamp(grid: Grid, placement: Placement): Grid {
  const tiles = grid.tiles.slice();
  const set = (p: Vec, kind: TileKind): void => {
    tiles[p.y * grid.width + p.x] = kind;
  };
  set(placement.start, Tile.Start);
  set(placement.exit, Tile.Exit);
  for (const p of placement.loot) set(p, Tile.Loot);
  return { width: grid.width, height: grid.height, tiles };
}

/** Throws GenerationError if no acceptable heist is found within HEIST_RULES limits. */
export function generateHeist(seedInput: string, tierInput: number): Heist {
  const seed = normalizeSeed(seedInput);
  if (seed === null) throw new Error(`Invalid seed "${seedInput}"`);
  const config = tierConfig(tierInput);
  const tier = config.tier;
  const size = config.gridSize;
  if (size % 2 === 0 || size < 5) throw new Error(`Tier ${tier} gridSize must be odd and >= 5`);
  if (config.lootCount < 1 || config.lootCount > HEIST_RULES.maxLoot) {
    throw new Error(`Tier ${tier} lootCount out of range`);
  }
  if (config.guardCount > GUARD_IDS.length) throw new Error(`Tier ${tier} has too many guards`);

  const rng = heistRng(seed, tier);
  const maxTicks = Math.floor(config.executeMs / config.tickMs);
  const horizon = maxTicks + 2;
  const [minPath, maxPath] = config.pathRange;
  let attempts = 0;

  for (let layout = 0; layout < HEIST_RULES.maxLayouts; layout++) {
    const tiles = carveMaze(rng, size);
    addLoops(rng, tiles, size, config.loopChance);
    addRooms(rng, tiles, size, config.roomCount);
    const base: Grid = { ...createGrid(size, size), tiles };
    const floors = floorTiles(tiles, size);

    for (let i = 0; i < HEIST_RULES.maxPlacementsPerLayout; i++) {
      attempts++;
      const placement = tryPlacement(rng, base, floors, config);
      if (placement === null) continue;
      const staticGrid = stamp(base, placement);
      const staticRoute = solve({ grid: staticGrid, ...placement, maxTicks });
      if (staticRoute === null || staticRoute.moves < minPath || staticRoute.moves > maxPath)
        continue;

      for (let h = 0; h < HEIST_RULES.hazardTries; h++) {
        const placed = placeHazards(rng, staticGrid, placement, config);
        if (placed === null) continue;
        const { grid, hazards } = placed;
        const optimal =
          hazards === NO_HAZARDS
            ? staticRoute
            : solve({
                grid,
                ...placement,
                maxTicks,
                dynamics: new HazardMap(grid, hazards, horizon).dynamics(),
                plates: hazards.plates,
                vents: hazards.vents,
              });
        if (
          optimal === null ||
          optimal.moves < minPath ||
          optimal.moves > maxPath + HEIST_RULES.pathSlack
        )
          continue;
        return { seed, tier, config, grid, ...placement, hazards, horizon, optimal, attempts };
      }
    }
  }
  throw new GenerationError(seed, tier);
}

/** True if every non-wall tile is reachable from `from` (generator invariant, used by tests). */
export function isFullyConnected(grid: Grid, from: Vec): boolean {
  const dist = distancesFrom(grid, from);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (
        inBounds(grid, x, y) &&
        tileAt(grid, x, y) !== Tile.Wall &&
        dist[y * grid.width + x] === -1
      ) {
        return false;
      }
    }
  }
  return true;
}
