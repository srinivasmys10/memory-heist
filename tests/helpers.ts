/** Test helpers: build heists by hand and drive the simulation tick by tick. */
import { HEIST_RULES, tierConfig } from '../src/config/tiers';
import type { Heist } from '../src/logic/generator';
import { makeGuard } from '../src/logic/guards';
import { Tile, findTiles, parseGrid, type Direction, type Vec } from '../src/logic/grid';
import { HazardMap, NO_HAZARDS, type HazardSet } from '../src/logic/hazards';
import type { Simulation } from '../src/logic/simulation';
import { solve, type Solution } from '../src/logic/solver';

export const STEP_OFFSET_MS = 10;

/** A heist from text rows (S, E, L required) with hand-placed hazards. */
export function heistFromRows(
  rows: readonly string[],
  hazards: Partial<HazardSet> = {},
  tier = 6,
): Heist {
  const grid = parseGrid(rows);
  const start = findTiles(grid, Tile.Start)[0];
  const exit = findTiles(grid, Tile.Exit)[0];
  if (start === undefined || exit === undefined) throw new Error('room needs S and E');
  const loot = findTiles(grid, Tile.Loot);
  const config = tierConfig(tier);
  const full: HazardSet = { ...NO_HAZARDS, ...hazards };
  const maxTicks = Math.floor(config.executeMs / config.tickMs);
  const horizon = maxTicks + 2;
  const optimal = solve({
    grid,
    start,
    exit,
    loot,
    maxTicks,
    dynamics: new HazardMap(grid, full, horizon).dynamics(),
    plates: full.plates,
    vents: full.vents,
  });
  const fallback: Solution = { ticks: 0, moves: 0, path: [start], actions: [] };
  return {
    seed: 'manual',
    tier,
    config,
    grid,
    start,
    exit,
    loot,
    hazards: full,
    horizon,
    optimal: optimal ?? fallback,
    attempts: 1,
  };
}

export { makeGuard };

/** Ready immediately, wait out blackout/planning; returns the execute start time. */
export function toExecute(sim: Simulation): number {
  sim.apply({ t: 0, kind: 'ready' });
  sim.advance(HEIST_RULES.blackoutMs + sim.heist.config.planningMs);
  if (sim.state.phase !== 'execute') throw new Error(`expected execute, got ${sim.state.phase}`);
  return sim.state.executeStartMs ?? 0;
}

/** Time inside tick `tick` of the execute phase. */
export function tickTime(sim: Simulation, tick: number): number {
  return (sim.state.executeStartMs ?? 0) + tick * sim.heist.config.tickMs + STEP_OFFSET_MS;
}

/** Plays solver actions one per tick (moves during the tick, waits skip it). */
export function playActions(
  sim: Simulation,
  actions: readonly (Direction | null)[],
  fromTick = 0,
): void {
  actions.forEach((dir, i) => {
    if (dir === null || sim.state.phase === 'ended') return;
    sim.apply({ t: tickTime(sim, fromTick + i), kind: 'move', dir });
  });
  if (sim.state.phase !== 'ended') sim.advance(tickTime(sim, fromTick + actions.length));
}

export const v = (x: number, y: number): Vec => ({ x, y });
