/**
 * Per-heist metrics: memory accuracy, route deviation, decision speed, glimpse efficiency,
 * completion time and the within-heist accuracy trend ("did focus hold?"). Pure functions over
 * plain data; `metricsFromSim` extracts that data from a finished Simulation.
 */
import { METRICS, tierConfig } from '../config/tiers';
import { utcDayKey } from './daily';
import type { HeistRecord } from './scoring';
import { DIRECTIONS, DIR_VECTORS, inBounds, isWalkable, tileAt, type Grid, type Vec } from './grid';
import type { Simulation } from './simulation';

export interface MetricsInput {
  readonly grid: Grid;
  /** Solver's zero-Heat route (positions per tick, waits repeat a tile). */
  readonly optimalPath: readonly Vec[];
  readonly optimalMoves: number;
  /** Every tile the player stood on, start first. */
  readonly trail: readonly Vec[];
  readonly moves: number;
  /** Times (ms) of every accepted move attempt, bumps included. */
  readonly attemptTimesMs: readonly number[];
  readonly bumpTimesMs: readonly number[];
  readonly laserHitTimesMs: readonly number[];
  readonly guardSpots: number;
  readonly executeStartMs: number | null;
  readonly endMs: number;
  readonly executeLimitMs: number;
  readonly glimpseUsedMs: number;
  /** Glimpse actually shown (extended glimpse included) and the tier's unassisted value. */
  readonly glimpseMs: number;
  readonly baseGlimpseMs: number;
}

export interface MetricsConfig {
  readonly idleThresholdMs: number;
  readonly trendBucketMs: number;
}

export interface HeistMetrics {
  readonly attempts: number;
  readonly bumps: number;
  readonly laserHits: number;
  readonly guardSpots: number;
  /** Share of move attempts without a bump or laser hit (0..1); null with no attempts. */
  readonly accuracy: number | null;
  /** Accuracy per trend bucket (minute) of the execute phase. */
  readonly accuracyByMinute: readonly (number | null)[];
  /** Accuracy in the first and second half of the execute phase. */
  readonly focus: readonly [number | null, number | null];
  /** Mean distance (tiles) of each step from the nearest tile of the safe route. */
  readonly deviationAvg: number;
  /** Share of steps that left the safe route. */
  readonly offRouteShare: number;
  readonly extraMoves: number;
  /** Median gap between move attempts (decision speed); null with fewer than 2 attempts. */
  readonly medianDecisionMs: number | null;
  /** Execute start to first attempt. */
  readonly firstMoveMs: number | null;
  /** Sum of every gap's excess over idleThresholdMs (start and end gaps included). */
  readonly idleMs: number;
  readonly executeUsedMs: number;
  /** executeUsedMs / executeLimitMs. */
  readonly timeRatio: number;
  /** Glimpse used / glimpse shown. */
  readonly glimpseUsedRatio: number;
  /** Share of the unassisted glimpse left unused (the early-ready share). */
  readonly earlyReadyRatio: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}

/** 1 - errors / attempts in [from, to). With no attempts: 0 if there were errors, else null. */
function accuracyIn(
  attempts: readonly number[],
  errors: readonly number[],
  from: number,
  to: number,
): number | null {
  const inRange = (t: number): boolean => t >= from && t < to;
  const a = attempts.filter(inRange).length;
  const e = errors.filter(inRange).length;
  if (a === 0) return e > 0 ? 0 : null;
  return clamp01(1 - e / a);
}

/** Multi-source BFS distance from the route's tiles over statically walkable tiles. */
function distanceToRoute(grid: Grid, route: readonly Vec[]): Int32Array {
  const w = grid.width;
  const dist = new Int32Array(w * grid.height).fill(-1);
  const queue = new Int32Array(w * grid.height);
  let tail = 0;
  for (const p of route) {
    if (!inBounds(grid, p.x, p.y)) continue;
    const i = p.y * w + p.x;
    if (dist[i] !== -1) continue;
    dist[i] = 0;
    queue[tail++] = i;
  }
  for (let head = 0; head < tail; head++) {
    const i = queue[head] ?? 0;
    const x = i % w;
    const y = (i - x) / w;
    for (const dir of DIRECTIONS) {
      const d = DIR_VECTORS[dir];
      const nx = x + d.x;
      const ny = y + d.y;
      if (!inBounds(grid, nx, ny) || !isWalkable(tileAt(grid, nx, ny))) continue;
      const n = ny * w + nx;
      if (dist[n] !== -1) continue;
      dist[n] = (dist[i] ?? 0) + 1;
      queue[tail++] = n;
    }
  }
  return dist;
}

export function computeMetrics(input: MetricsInput, config: MetricsConfig = METRICS): HeistMetrics {
  const start = input.executeStartMs;
  const attempts = input.attemptTimesMs;
  const errors = [...input.bumpTimesMs, ...input.laserHitTimesMs];
  const end = Math.max(input.endMs, start ?? 0);
  const used = start === null ? 0 : end - start;

  // Accuracy, overall and over time.
  const accuracy = accuracyIn(attempts, errors, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
  const byMinute: (number | null)[] = [];
  let focus: [number | null, number | null] = [null, null];
  if (start !== null) {
    const buckets = Math.max(1, Math.ceil(used / config.trendBucketMs));
    for (let b = 0; b < buckets; b++) {
      const from = b === 0 ? Number.NEGATIVE_INFINITY : start + b * config.trendBucketMs;
      const to =
        b === buckets - 1 ? Number.POSITIVE_INFINITY : start + (b + 1) * config.trendBucketMs;
      byMinute.push(accuracyIn(attempts, errors, from, to));
    }
    const mid = start + used / 2;
    focus = [
      accuracyIn(attempts, errors, Number.NEGATIVE_INFINITY, mid),
      accuracyIn(attempts, errors, mid, Number.POSITIVE_INFINITY),
    ];
  }

  // Route deviation from the safe route.
  const dist = distanceToRoute(input.grid, input.optimalPath);
  let sum = 0;
  let off = 0;
  let steps = 0;
  for (let i = 1; i < input.trail.length; i++) {
    const p = input.trail[i];
    if (p === undefined) continue;
    // A vent entrance is passed through instantly (the next point is the far vent): skip it.
    const next = input.trail[i + 1];
    if (next !== undefined && Math.abs(next.x - p.x) + Math.abs(next.y - p.y) > 1) continue;
    const d = Math.max(0, dist[p.y * input.grid.width + p.x] ?? 0);
    sum += d;
    if (d > 0) off++;
    steps++;
  }

  // Decision speed and idle time.
  const gaps: number[] = [];
  for (let i = 1; i < attempts.length; i++) gaps.push((attempts[i] ?? 0) - (attempts[i - 1] ?? 0));
  let idle = 0;
  if (start !== null) {
    const marks = [start, ...attempts, end];
    for (let i = 1; i < marks.length; i++)
      idle += Math.max(0, (marks[i] ?? 0) - (marks[i - 1] ?? 0) - config.idleThresholdMs);
  }
  const first = attempts[0];

  return {
    attempts: attempts.length,
    bumps: input.bumpTimesMs.length,
    laserHits: input.laserHitTimesMs.length,
    guardSpots: input.guardSpots,
    accuracy,
    accuracyByMinute: byMinute,
    focus,
    deviationAvg: steps === 0 ? 0 : sum / steps,
    offRouteShare: steps === 0 ? 0 : off / steps,
    extraMoves: Math.max(0, input.moves - input.optimalMoves),
    medianDecisionMs: median(gaps),
    firstMoveMs: start === null || first === undefined ? null : first - start,
    idleMs: idle,
    executeUsedMs: used,
    timeRatio: input.executeLimitMs > 0 ? clamp01(used / input.executeLimitMs) : 0,
    glimpseUsedRatio: input.glimpseMs > 0 ? clamp01(input.glimpseUsedMs / input.glimpseMs) : 0,
    earlyReadyRatio:
      input.baseGlimpseMs > 0 ? clamp01(1 - input.glimpseUsedMs / input.baseGlimpseMs) : 0,
  };
}

export function metricsInputFromSim(sim: Simulation): MetricsInput {
  const s = sim.state;
  const h = sim.heist;
  return {
    grid: h.grid,
    optimalPath: h.optimal.path,
    optimalMoves: h.optimal.moves,
    trail: sim.path,
    moves: s.moves,
    attemptTimesMs: sim.moveTimesMs,
    bumpTimesMs: sim.bumpLog.map((b) => b.t),
    laserHitTimesMs: sim.heatLog.filter((p) => p.source === 'laser').map((p) => p.t),
    guardSpots: sim.heatLog.filter((p) => p.source === 'guard').length,
    executeStartMs: s.executeStartMs,
    endMs: s.endMs ?? s.timeMs,
    executeLimitMs: h.config.executeMs,
    glimpseUsedMs: s.glimpseUsedMs ?? s.glimpseMs,
    glimpseMs: s.glimpseMs,
    baseGlimpseMs: tierConfig(h.tier).glimpseMs,
  };
}

export function metricsFromSim(sim: Simulation): HeistMetrics {
  return computeMetrics(metricsInputFromSim(sim));
}

// ---------------------------------------------------------------- trends (Stats screen)

export interface TrendPoint {
  /** 'YYYY-MM-DD' for daily points, the record id for per-heist points. */
  readonly key: string;
  readonly heists: number;
  /** Mean memory accuracy (0..1), null when nothing was measured. */
  readonly accuracy: number | null;
  /** Median of the heists' median decision times (ms). */
  readonly decisionMs: number | null;
}

export type TrendRecord = Pick<HeistRecord, 'id' | 'finishedAt' | 'accuracy' | 'medianDecisionMs'>;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Calendar day of a timestamp, in UTC or in the device's local time zone. */
export function dayKeyOf(ms: number, utc: boolean): string {
  const d = new Date(ms);
  return utc ? utcDayKey(d) : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** The last `days` calendar days ending today, oldest first (DST-safe: steps by date). */
export function recentDayKeys(now: number, days: number, utc: boolean): string[] {
  const d = new Date(now);
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = utc
      ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - i))
      : new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, 12);
    keys.push(dayKeyOf(day.getTime(), utc));
  }
  return keys;
}

function point(key: string, records: readonly TrendRecord[]): TrendPoint {
  const acc = records.map((r) => r.accuracy).filter((a): a is number => a !== null);
  const dec = records.map((r) => r.medianDecisionMs).filter((m): m is number => m !== null);
  return {
    key,
    heists: records.length,
    accuracy: acc.length === 0 ? null : acc.reduce((a, b) => a + b, 0) / acc.length,
    decisionMs: median(dec),
  };
}

/** One point per day for the last `days` days (days without heists have nulls). */
export function dailyTrend(
  history: readonly TrendRecord[],
  now: number,
  days: number,
  utc = false,
): TrendPoint[] {
  const keys = recentDayKeys(now, days, utc);
  const byDay = new Map<string, TrendRecord[]>(keys.map((k) => [k, []]));
  for (const r of history) byDay.get(dayKeyOf(r.finishedAt, utc))?.push(r);
  return keys.map((k) => point(k, byDay.get(k) ?? []));
}

/** One point per heist for the last `count` heists, oldest first. */
export function heistTrend(history: readonly TrendRecord[], count: number): TrendPoint[] {
  return history.slice(-count).map((r) => point(r.id, [r]));
}
