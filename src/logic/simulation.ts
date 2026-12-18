/**
 * Deterministic heist simulation: a fixed-tick state machine over integer milliseconds.
 * (seed, tier, options, input log) always produces the same run, so the run can be replayed,
 * resumed after the tab is closed (M7) and compared with the solver path (M6).
 * Scenes only render this state and forward input; they never decide outcomes.
 *
 * Timeline (ms of active play; pausing stops the clock):
 *   glimpse  [0, glimpseEnd)        lit room; "ready" ends it early
 *   blackout [.., +blackoutMs)      lights fade out
 *   planning [.., +planningMs)      dark, no moves; "ready" skips it (absent if 0)
 *   execute  [.., deadline)         one tick every tickMs; deadline shrinks with bump penalties
 *   ended                           escaped | timeout | caught
 *
 * Heat (soft alarms): stepping onto an active laser, or standing on a laser or inside a guard's
 * vision cone at a tick boundary, adds 1 Heat; then no more Heat for heatGraceTicks ticks.
 * maxHeat Heat ends the heist as "caught". See hazards.ts for the timing contract.
 */
import { HEIST_OVERRIDES, HEIST_RULES } from '../config/tiers';
import type { Heist } from './generator';
import { generateHeist } from './generator';
import { Tile, tileAt, tryMove, type Direction, type Vec } from './grid';
import { HazardMap } from './hazards';

export type Phase = 'glimpse' | 'blackout' | 'planning' | 'execute' | 'ended';
export type Outcome = 'escaped' | 'timeout' | 'caught';
export type HeatSource = 'guard' | 'laser';

export interface TrailPoint {
  readonly pos: Vec;
  /** Execute tick during which the player arrived (0 for the start). */
  readonly tick: number;
}

export interface HeatPoint {
  readonly at: Vec;
  readonly tick: number;
  /** Active play time (ms) when it happened. */
  readonly t: number;
  readonly source: HeatSource;
}

export interface BumpPoint {
  readonly at: Vec;
  readonly t: number;
  readonly reason: 'wall' | 'edge' | 'door';
}

export type SimInput =
  | { readonly t: number; readonly kind: 'ready' }
  | { readonly t: number; readonly kind: 'peek' }
  | { readonly t: number; readonly kind: 'move'; readonly dir: Direction };

export type SimEvent =
  | { readonly kind: 'phase'; readonly phase: Phase }
  | { readonly kind: 'moved'; readonly from: Vec; readonly to: Vec; readonly dir: Direction }
  | {
      readonly kind: 'bump';
      readonly at: Vec;
      readonly dir: Direction;
      readonly reason: 'wall' | 'edge' | 'door';
    }
  | { readonly kind: 'heat'; readonly source: HeatSource; readonly heat: number; readonly at: Vec }
  | { readonly kind: 'guard-near'; readonly distance: number }
  | { readonly kind: 'vent'; readonly from: Vec; readonly to: Vec }
  | { readonly kind: 'plate'; readonly at: Vec; readonly door: Vec }
  | { readonly kind: 'peek'; readonly remaining: number }
  | { readonly kind: 'loot'; readonly at: Vec; readonly remaining: number }
  | { readonly kind: 'exit-locked'; readonly at: Vec }
  | { readonly kind: 'tick'; readonly tick: number }
  | { readonly kind: 'ended'; readonly outcome: Outcome };

export interface HeistOptions {
  /** Extended-glimpse assist (Settings). Flagged on results; not for personal bests. */
  readonly glimpseMultiplier: number;
  /** Peeks this heist may use: min(tier limit, the profile's bank) when it started. */
  readonly peekAllowance?: number;
  /** G5: patrol guards removed for this run. */
  readonly noGuards?: boolean;
  /** G5: peeks disabled for this run. */
  readonly noPeek?: boolean;
  /** G5: execute timer multiplier (1 = normal, <1 = faster). Clamped to [min, 1]. */
  readonly timerScale?: number;
}

export const DEFAULT_HEIST_OPTIONS: HeistOptions = { glimpseMultiplier: 1, peekAllowance: 0 };

/** Everything needed to rebuild a run exactly: regenerate, replay the log, advance the clock. */
export interface SimSnapshot {
  readonly version: 1;
  readonly seed: string;
  readonly tier: number;
  readonly options: HeistOptions;
  readonly log: readonly SimInput[];
  readonly timeMs: number;
}

export interface SimState {
  readonly phase: Phase;
  readonly outcome: Outcome | null;
  /** Active play time since the glimpse started. */
  readonly timeMs: number;
  readonly glimpseMs: number;
  /** How much of the glimpse window was used (set when it ends). */
  readonly glimpseUsedMs: number | null;
  readonly phaseStartMs: number;
  readonly executeStartMs: number | null;
  readonly endMs: number | null;
  readonly tick: number;
  readonly position: Vec;
  readonly lootMask: number;
  readonly lootCollected: number;
  /** Bit i set = pressure plate i pressed (its door is open for good). */
  readonly plateMask: number;
  readonly moves: number;
  readonly bumps: number;
  readonly penaltyMs: number;
  readonly heat: number;
  /** Tick at which Heat was last gained (grace period), or null. */
  readonly lastHeatTick: number | null;
  readonly peeksUsed: number;
  /** The current peek shows the room until this time. */
  readonly peekEndMs: number | null;
}

type MutableState = { -readonly [K in keyof SimState]: SimState[K] };

export class Simulation {
  readonly heist: Heist;
  readonly options: HeistOptions;
  /** Precomputed hazard state (doors, lasers, guard vision, plates, vents). */
  readonly hazards: HazardMap;
  readonly peekAllowance: number;
  private readonly s: MutableState;
  private readonly inputLog: SimInput[] = [];
  private readonly pending: SimEvent[] = [];
  private readonly trailPoints: TrailPoint[];
  private readonly heatPoints: HeatPoint[] = [];
  private readonly bumpPoints: BumpPoint[] = [];
  private readonly moveTimes: number[] = [];
  private lastMoveMs = Number.NEGATIVE_INFINITY;

  constructor(heist: Heist, options: HeistOptions = DEFAULT_HEIST_OPTIONS) {
    this.heist = heist;
    const glimpseMultiplier = Number.isFinite(options.glimpseMultiplier)
      ? Math.max(1, options.glimpseMultiplier)
      : 1;
    const noGuards = options.noGuards === true;
    const noPeek = options.noPeek === true;
    const rawScale = options.timerScale;
    const timerScale =
      typeof rawScale === 'number' && Number.isFinite(rawScale)
        ? Math.min(1, Math.max(HEIST_OVERRIDES.minTimerScale, rawScale))
        : 1;
    const peeks = options.peekAllowance;
    const peekAllowance =
      !noPeek && Number.isFinite(peeks) && peeks !== undefined
        ? Math.max(0, Math.min(Math.floor(peeks), heist.config.peekCharges))
        : 0;
    this.options = { glimpseMultiplier, peekAllowance, noGuards, noPeek, timerScale };
    this.peekAllowance = peekAllowance;
    const hazards = noGuards ? { ...heist.hazards, guards: [] } : heist.hazards;
    this.hazards = new HazardMap(heist.grid, hazards, heist.horizon);
    this.s = {
      phase: 'glimpse',
      outcome: null,
      timeMs: 0,
      glimpseMs: Math.round(heist.config.glimpseMs * glimpseMultiplier),
      glimpseUsedMs: null,
      phaseStartMs: 0,
      executeStartMs: null,
      endMs: null,
      tick: 0,
      position: heist.start,
      lootMask: 0,
      lootCollected: 0,
      plateMask: 0,
      moves: 0,
      bumps: 0,
      penaltyMs: 0,
      heat: 0,
      lastHeatTick: null,
      peeksUsed: 0,
      peekEndMs: null,
    };
    this.trailPoints = [{ pos: heist.start, tick: 0 }];
  }

  get state(): SimState {
    return this.s;
  }

  /** Accepted inputs, in order. Replaying them reproduces this run. */
  get log(): readonly SimInput[] {
    return this.inputLog;
  }

  /** Every position the player stood on, start first (for the path reveal). */
  get path(): Vec[] {
    return this.trailPoints.map((p) => p.pos);
  }

  /** Positions with the tick each was reached (for the replay on the result screen). */
  get trail(): readonly TrailPoint[] {
    return this.trailPoints;
  }

  /** Where and when Heat was gained. */
  get heatLog(): readonly HeatPoint[] {
    return this.heatPoints;
  }

  /** Where and when the player bumped into a wall, the edge or a shut door. */
  get bumpLog(): readonly BumpPoint[] {
    return this.bumpPoints;
  }

  /** Time of each accepted move (decision-speed metrics, M6). */
  get moveTimesMs(): readonly number[] {
    return this.moveTimes;
  }

  get peeksLeft(): number {
    return this.peekAllowance - this.s.peeksUsed;
  }

  /** Ms until a peek can be used (0 = now), or null when none are left or not in execute.
   * Peeks are also available during the planning phase (G4), immediately. */
  get peekReadyInMs(): number | null {
    const s = this.s;
    if (this.peeksLeft <= 0) return null;
    if (s.phase !== 'execute' && s.phase !== 'planning') return null;
    const base = s.phase === 'planning' ? s.phaseStartMs : (s.executeStartMs ?? 0);
    const delay = s.phase === 'planning' ? 0 : HEIST_RULES.peekDelayMs;
    const unlock = base + delay;
    return Math.max(0, unlock - s.timeMs, (s.peekEndMs ?? 0) - s.timeMs);
  }

  /** The room is being shown by a peek right now. */
  get peeking(): boolean {
    const s = this.s;
    return (
      (s.phase === 'execute' || s.phase === 'planning') &&
      s.peekEndMs !== null &&
      s.timeMs < s.peekEndMs
    );
  }

  get lootTotal(): number {
    return this.heist.loot.length;
  }

  /** Execute time allowed in this run (tier limit scaled by the G5 timer override). */
  get executeMs(): number {
    return Math.round(this.heist.config.executeMs * (this.options.timerScale ?? 1));
  }

  /** Any G5 / assist override is active: the run is flagged and never counts as a best. */
  get overridesActive(): boolean {
    const o = this.options;
    return (
      o.glimpseMultiplier > 1 ||
      o.noGuards === true ||
      o.noPeek === true ||
      (o.timerScale ?? 1) !== 1
    );
  }

  /** Remaining execute time (0 before execute starts and after the end). */
  get remainingMs(): number {
    const s = this.s;
    if (s.phase !== 'execute') return 0;
    return Math.max(0, this.deadline() - s.timeMs);
  }

  /** Remaining time in the current timed phase (glimpse, blackout, planning, execute). */
  get phaseRemainingMs(): number {
    const end = this.phaseEnd();
    return end === null ? 0 : Math.max(0, end - this.s.timeMs);
  }

  /** Length of the current timed phase. */
  get phaseDurationMs(): number {
    const s = this.s;
    switch (s.phase) {
      case 'glimpse':
        return s.glimpseMs;
      case 'blackout':
        return HEIST_RULES.blackoutMs;
      case 'planning':
        return this.heist.config.planningMs;
      case 'execute':
        return this.executeMs;
      case 'ended':
        return 0;
    }
  }

  /** Hands queued events to `fn` in order, then clears them. */
  drainEvents(fn: (event: SimEvent) => void): void {
    for (const event of this.pending) fn(event);
    this.pending.length = 0;
  }

  /** Advances the clock to `toMs`, processing phase changes, ticks and the deadline in order. */
  advance(toMs: number): void {
    const target = Math.floor(toMs);
    const s = this.s;
    if (target <= s.timeMs) return;
    while (s.phase !== 'ended') {
      const next = this.nextBoundary();
      if (next === null || next > target) break;
      s.timeMs = next;
      this.processBoundary();
    }
    if (s.phase !== 'ended') s.timeMs = target;
  }

  /**
   * Applies an input at time `input.t` (>= current time; the clock advances to it first).
   * Returns false if the input had no effect in the current phase. Only accepted inputs are
   * logged, so replays never depend on rejected ones.
   */
  apply(input: SimInput): boolean {
    const t = Math.floor(input.t);
    if (t < this.s.timeMs)
      throw new Error(`Input at ${t}ms is before the clock (${this.s.timeMs}ms)`);
    this.advance(t);
    const s = this.s;
    if (s.phase === 'ended') return false;
    const accepted =
      input.kind === 'ready'
        ? this.ready()
        : input.kind === 'peek'
          ? this.peek()
          : this.move(input.dir);
    if (accepted) {
      this.inputLog.push(
        input.kind === 'move'
          ? { t, kind: 'move', dir: input.dir }
          : input.kind === 'ready'
            ? { t, kind: 'ready' }
            : { t, kind: 'peek' },
      );
    }
    return accepted;
  }

  snapshot(): SimSnapshot {
    return {
      version: 1,
      seed: this.heist.seed,
      tier: this.heist.tier,
      options: this.options,
      log: this.inputLog.slice(),
      timeMs: this.s.timeMs,
    };
  }

  /** Rebuilds a run from a snapshot. Events produced while replaying are discarded. */
  static restore(snapshot: SimSnapshot, heist?: Heist): Simulation {
    const base = heist ?? generateHeist(snapshot.seed, snapshot.tier);
    const sim = new Simulation(base, snapshot.options);
    for (const input of snapshot.log) sim.apply(input);
    sim.advance(snapshot.timeMs);
    sim.pending.length = 0;
    return sim;
  }

  /** Replays a log to `untilMs` (or just past the last input). */
  static replay(
    heist: Heist,
    log: readonly SimInput[],
    options?: HeistOptions,
    untilMs?: number,
  ): Simulation {
    const sim = new Simulation(heist, options);
    for (const input of log) sim.apply(input);
    const last = log[log.length - 1];
    sim.advance(untilMs ?? (last === undefined ? 0 : last.t));
    sim.pending.length = 0;
    return sim;
  }

  // ------------------------------------------------------------------ internals

  private deadline(): number {
    const s = this.s;
    return (s.executeStartMs ?? 0) + this.executeMs - s.penaltyMs;
  }

  private phaseEnd(): number | null {
    const s = this.s;
    switch (s.phase) {
      case 'glimpse':
        return s.glimpseMs;
      case 'blackout':
        return s.phaseStartMs + HEIST_RULES.blackoutMs;
      case 'planning':
        return s.phaseStartMs + this.heist.config.planningMs;
      case 'execute':
        return this.deadline();
      case 'ended':
        return null;
    }
  }

  private nextBoundary(): number | null {
    const s = this.s;
    if (s.phase !== 'execute') return this.phaseEnd();
    const nextTick = (s.executeStartMs ?? 0) + (s.tick + 1) * this.heist.config.tickMs;
    return Math.min(nextTick, this.deadline());
  }

  private processBoundary(): void {
    const s = this.s;
    switch (s.phase) {
      case 'glimpse':
        this.endGlimpse();
        return;
      case 'blackout':
        this.enter(this.heist.config.planningMs > 0 ? 'planning' : 'execute');
        return;
      case 'planning':
        this.enter('execute');
        return;
      case 'execute':
        if (s.timeMs >= this.deadline()) {
          this.end('timeout');
          return;
        }
        s.tick++;
        this.pending.push({ kind: 'tick', tick: s.tick });
        this.checkTile();
        return;
      case 'ended':
        return;
    }
  }

  private enter(phase: Phase): void {
    const s = this.s;
    s.phase = phase;
    s.phaseStartMs = s.timeMs;
    if (phase === 'execute') {
      s.executeStartMs = s.timeMs;
      s.tick = 0;
    }
    this.pending.push({ kind: 'phase', phase });
  }

  private endGlimpse(): void {
    this.s.glimpseUsedMs = this.s.timeMs;
    this.enter('blackout');
  }

  private end(outcome: Outcome): void {
    const s = this.s;
    s.outcome = outcome;
    s.endMs = s.timeMs;
    this.enter('ended');
    this.pending.push({ kind: 'ended', outcome });
  }

  /** Boundary check: lasers and guard vision on the player's tile, then the footstep cue. */
  private checkTile(): void {
    const s = this.s;
    const p = s.position;
    if (this.hazards.laserOn(p.x, p.y, s.tick)) this.addHeat('laser', p);
    else if (this.hazards.seen(p.x, p.y, s.tick)) this.addHeat('guard', p);
    if (s.phase !== 'execute') return;
    const distance = this.hazards.nearestGuardDistance(p, s.tick);
    if (distance <= HEIST_RULES.cueRange) this.pending.push({ kind: 'guard-near', distance });
  }

  private addHeat(source: HeatSource, at: Vec): void {
    const s = this.s;
    if (s.lastHeatTick !== null && s.tick - s.lastHeatTick < HEIST_RULES.heatGraceTicks) return;
    s.heat++;
    s.lastHeatTick = s.tick;
    this.heatPoints.push({ at, tick: s.tick, t: s.timeMs, source });
    this.pending.push({ kind: 'heat', source, heat: s.heat, at });
    if (s.heat >= HEIST_RULES.maxHeat) this.end('caught');
  }

  private peek(): boolean {
    const s = this.s;
    if (this.peekReadyInMs !== 0) return false;
    s.peeksUsed++;
    s.peekEndMs = s.timeMs + HEIST_RULES.peekMs;
    this.pending.push({ kind: 'peek', remaining: this.peeksLeft });
    return true;
  }

  private ready(): boolean {
    const phase = this.s.phase;
    if (phase === 'glimpse') {
      this.endGlimpse();
      return true;
    }
    if (phase === 'planning') {
      this.enter('execute');
      return true;
    }
    return false;
  }

  private move(dir: Direction): boolean {
    const s = this.s;
    if (s.phase !== 'execute') return false;
    if (s.timeMs - this.lastMoveMs < HEIST_RULES.minMoveIntervalMs) return false;
    this.lastMoveMs = s.timeMs;
    this.moveTimes.push(s.timeMs);
    const from = s.position;
    const outcome = tryMove(this.heist.grid, from, dir);
    const doorShut =
      outcome.kind === 'moved' &&
      this.hazards.entryBlocked(outcome.to.x, outcome.to.y, s.tick, s.plateMask);

    if (outcome.kind === 'blocked' || doorShut) {
      s.bumps++;
      s.penaltyMs += HEIST_RULES.bumpPenaltyMs;
      const at = outcome.kind === 'blocked' ? outcome.at : outcome.to;
      const reason = outcome.kind === 'blocked' ? outcome.reason : 'door';
      this.bumpPoints.push({ at, t: s.timeMs, reason });
      this.pending.push({ kind: 'bump', at, dir, reason });
      if (s.timeMs >= this.deadline()) this.end('timeout');
      return true;
    }

    const step = outcome.to;
    s.position = step;
    s.moves++;
    this.trailPoints.push({ pos: step, tick: s.tick });
    this.pending.push({ kind: 'moved', from, to: step, dir });

    if (this.hazards.laserOn(step.x, step.y, s.tick)) {
      this.addHeat('laser', step);
      if (s.outcome !== null) return true;
    }
    const partner = this.hazards.ventPartner(step.x, step.y);
    if (partner !== null) {
      s.position = partner;
      this.trailPoints.push({ pos: partner, tick: s.tick });
      this.pending.push({ kind: 'vent', from: step, to: partner });
    }
    const to = s.position;

    const plate = this.hazards.plateIndex(to.x, to.y);
    if (plate >= 0 && (s.plateMask & (1 << plate)) === 0) {
      s.plateMask |= 1 << plate;
      const link = this.heist.hazards.plates[plate];
      if (link !== undefined) this.pending.push({ kind: 'plate', at: to, door: link.door });
    }
    const lootIndex = this.heist.loot.findIndex((p) => p.x === to.x && p.y === to.y);
    if (lootIndex >= 0 && (s.lootMask & (1 << lootIndex)) === 0) {
      s.lootMask |= 1 << lootIndex;
      s.lootCollected++;
      this.pending.push({ kind: 'loot', at: to, remaining: this.lootTotal - s.lootCollected });
    }
    if (tileAt(this.heist.grid, to.x, to.y) === Tile.Exit) {
      if (s.lootCollected === this.lootTotal) this.end('escaped');
      else this.pending.push({ kind: 'exit-locked', at: to });
    }
    return true;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const DIR_SET: readonly string[] = ['up', 'right', 'down', 'left'];

/** Validates untyped data (scene data now, saved runs in M7) as a SimSnapshot. */
export function isSimSnapshot(value: unknown): value is SimSnapshot {
  if (!isRecord(value)) return false;
  if (value['version'] !== 1 || typeof value['seed'] !== 'string') return false;
  if (typeof value['tier'] !== 'number' || typeof value['timeMs'] !== 'number') return false;
  const options = value['options'];
  if (!isRecord(options) || typeof options['glimpseMultiplier'] !== 'number') return false;
  const peeks = options['peekAllowance'];
  if (peeks !== undefined && typeof peeks !== 'number') return false;
  for (const key of ['noGuards', 'noPeek']) {
    const flag = options[key];
    if (flag !== undefined && typeof flag !== 'boolean') return false;
  }
  const timerScale = options['timerScale'];
  if (timerScale !== undefined && (typeof timerScale !== 'number' || !Number.isFinite(timerScale)))
    return false;
  const log = value['log'];
  if (!Array.isArray(log)) return false;
  let last = 0;
  for (const entry of log as unknown[]) {
    if (!isRecord(entry) || typeof entry['t'] !== 'number' || entry['t'] < last) return false;
    last = entry['t'];
    if (entry['kind'] === 'ready' || entry['kind'] === 'peek') continue;
    if (
      entry['kind'] !== 'move' ||
      typeof entry['dir'] !== 'string' ||
      !DIR_SET.includes(entry['dir'])
    )
      return false;
  }
  return true;
}

/** Plain-data outcome of a finished (or abandoned) run, passed to the result screen. */
export interface RunSummary {
  readonly seed: string;
  readonly tier: number;
  readonly outcome: Outcome | null;
  /** Execute time used (ms), and the limit. */
  readonly executeUsedMs: number;
  readonly executeLimitMs: number;
  readonly penaltyMs: number;
  readonly bumps: number;
  readonly moves: number;
  readonly heat: number;
  readonly lootCollected: number;
  readonly lootTotal: number;
  readonly glimpseUsedMs: number;
  readonly glimpseMs: number;
  readonly optimalMoves: number;
  readonly glimpseMultiplier: number;
  readonly peeksUsed: number;
  /** A G5 override (or extended glimpse) was active: flagged, not a personal best. */
  readonly overridden: boolean;
}

export function summarize(sim: Simulation): RunSummary {
  const s = sim.state;
  const start = s.executeStartMs;
  const end = s.endMs ?? s.timeMs;
  return {
    seed: sim.heist.seed,
    tier: sim.heist.tier,
    outcome: s.outcome,
    executeUsedMs: start === null ? 0 : Math.max(0, end - start),
    executeLimitMs: sim.executeMs,
    penaltyMs: s.penaltyMs,
    bumps: s.bumps,
    moves: s.moves,
    heat: s.heat,
    lootCollected: s.lootCollected,
    lootTotal: sim.lootTotal,
    glimpseUsedMs: s.glimpseUsedMs ?? s.glimpseMs,
    glimpseMs: s.glimpseMs,
    optimalMoves: sim.heist.optimal.moves,
    glimpseMultiplier: sim.options.glimpseMultiplier,
    peeksUsed: s.peeksUsed,
    overridden: sim.overridesActive,
  };
}

const SUMMARY_NUMBERS = [
  'tier',
  'executeUsedMs',
  'executeLimitMs',
  'penaltyMs',
  'bumps',
  'moves',
  'heat',
  'lootCollected',
  'lootTotal',
  'glimpseUsedMs',
  'glimpseMs',
  'optimalMoves',
  'glimpseMultiplier',
  'peeksUsed',
] as const;
const OUTCOMES: readonly (Outcome | null)[] = ['escaped', 'timeout', 'caught', null];

/** Validates untyped data (scene data, later saved results) as a RunSummary. */
export function isRunSummary(value: unknown): value is RunSummary {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Record<keyof RunSummary, unknown>>;
  if (typeof v.seed !== 'string') return false;
  if (!OUTCOMES.includes(v.outcome as Outcome | null)) return false;
  if (typeof v.overridden !== 'boolean') return false;
  return SUMMARY_NUMBERS.every((key) => typeof v[key] === 'number' && Number.isFinite(v[key]));
}
