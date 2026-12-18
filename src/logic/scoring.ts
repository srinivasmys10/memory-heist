/**
 * Score, stars and the per-heist record. Pure. Accuracy matters more than speed: speed and
 * early-ready bonuses only count on Heat-free escapes and shrink with every bump, and bumps and
 * Heat cost points on top.
 */
import { HEIST_MODES, type HeistMode } from '../config/constants';
import { SCORING, tierConfig } from '../config/tiers';
import { metricsFromSim, type HeistMetrics } from './metrics';
import { summarize, type Outcome, type RunSummary, type Simulation } from './simulation';

export interface ScoringConfig {
  readonly completion: number;
  readonly perLoot: number;
  readonly speedMax: number;
  readonly readyMax: number;
  readonly bumpPenalty: number;
  readonly heatPenalty: number;
  readonly speedLossPerBump: number;
  readonly starRatios: readonly [number, number];
}

export interface ScoreInput {
  readonly outcome: Outcome | null;
  readonly lootCollected: number;
  readonly lootTotal: number;
  readonly heat: number;
  readonly bumps: number;
  readonly executeUsedMs: number;
  readonly executeLimitMs: number;
  readonly glimpseUsedMs: number;
  /** The tier's unassisted glimpse: extended glimpse never earns a bigger early bonus. */
  readonly baseGlimpseMs: number;
}

export interface ScoreParts {
  readonly completion: number;
  readonly loot: number;
  readonly speed: number;
  readonly ready: number;
  readonly bumpPenalty: number;
  readonly heatPenalty: number;
}

export type Stars = 0 | 1 | 2 | 3;

export interface Score {
  readonly total: number;
  /** Best possible score for this heist. */
  readonly max: number;
  readonly ratio: number;
  readonly stars: Stars;
  readonly parts: ScoreParts;
  /** Speed and early-ready bonuses applied (Heat-free escape). */
  readonly speedEligible: boolean;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function computeScore(input: ScoreInput, config: ScoringConfig = SCORING): Score {
  const escaped = input.outcome === 'escaped';
  const speedEligible = escaped && input.heat === 0;
  const timeLeft =
    input.executeLimitMs > 0 ? clamp01(1 - input.executeUsedMs / input.executeLimitMs) : 0;
  const early =
    input.baseGlimpseMs > 0 ? clamp01(1 - input.glimpseUsedMs / input.baseGlimpseMs) : 0;
  const care = clamp01(1 - config.speedLossPerBump * Math.max(0, input.bumps));
  const parts: ScoreParts = {
    completion: escaped ? config.completion : 0,
    loot: config.perLoot * Math.max(0, input.lootCollected),
    speed: speedEligible ? Math.round(config.speedMax * timeLeft * care) : 0,
    ready: speedEligible ? Math.round(config.readyMax * early * care) : 0,
    bumpPenalty: config.bumpPenalty * Math.max(0, input.bumps),
    heatPenalty: config.heatPenalty * Math.max(0, input.heat),
  };
  const total = Math.max(
    0,
    parts.completion +
      parts.loot +
      parts.speed +
      parts.ready -
      parts.bumpPenalty -
      parts.heatPenalty,
  );
  const max =
    config.completion + config.perLoot * input.lootTotal + config.speedMax + config.readyMax;
  const ratio = max > 0 ? total / max : 0;
  const [two, three] = config.starRatios;
  let stars: Stars = 0;
  if (escaped) stars = 1;
  if (escaped && ratio >= two) stars = 2;
  if (escaped && ratio >= three && input.heat === 0) stars = 3;
  return { total, max, ratio, stars, parts, speedEligible };
}

export function scoreInputFromSummary(s: RunSummary): ScoreInput {
  return {
    outcome: s.outcome,
    lootCollected: s.lootCollected,
    lootTotal: s.lootTotal,
    heat: s.heat,
    bumps: s.bumps,
    executeUsedMs: s.executeUsedMs,
    executeLimitMs: s.executeLimitMs,
    glimpseUsedMs: s.glimpseUsedMs,
    baseGlimpseMs: tierConfig(s.tier).glimpseMs,
  };
}

/** One finished heist, as kept in history (persisted from M7, charted in M8). */
export interface HeistRecord {
  readonly id: string;
  readonly finishedAt: number;
  readonly mode: HeistMode;
  readonly seed: string;
  readonly tier: number;
  readonly outcome: Outcome | null;
  readonly score: number;
  readonly stars: Stars;
  readonly heat: number;
  readonly bumps: number;
  readonly laserHits: number;
  readonly accuracy: number | null;
  readonly accuracyByMinute: readonly (number | null)[];
  readonly deviationAvg: number;
  readonly extraMoves: number;
  readonly medianDecisionMs: number | null;
  readonly idleMs: number;
  readonly executeUsedMs: number;
  readonly executeLimitMs: number;
  readonly glimpseUsedMs: number;
  readonly glimpseMs: number;
  /** Extended glimpse was on: excluded from personal bests. */
  readonly assisted: boolean;
  readonly peeksUsed: number;
}

export function buildRecord(
  summary: RunSummary,
  metrics: HeistMetrics,
  score: Score,
  mode: HeistMode,
  finishedAt: number,
): HeistRecord {
  return {
    id: `${finishedAt.toString(36)}-${summary.seed}-${summary.tier}`,
    finishedAt,
    mode,
    seed: summary.seed,
    tier: summary.tier,
    outcome: summary.outcome,
    score: score.total,
    stars: score.stars,
    heat: summary.heat,
    bumps: summary.bumps,
    laserHits: metrics.laserHits,
    accuracy: metrics.accuracy,
    accuracyByMinute: metrics.accuracyByMinute,
    deviationAvg: metrics.deviationAvg,
    extraMoves: metrics.extraMoves,
    medianDecisionMs: metrics.medianDecisionMs,
    idleMs: metrics.idleMs,
    executeUsedMs: summary.executeUsedMs,
    executeLimitMs: summary.executeLimitMs,
    glimpseUsedMs: summary.glimpseUsedMs,
    glimpseMs: summary.glimpseMs,
    assisted: summary.glimpseMultiplier > 1 || summary.overridden,
    peeksUsed: summary.peeksUsed,
  };
}

/** Best unassisted record for a tier (highest score; earliest wins ties). */
export function bestOf(records: readonly HeistRecord[], tier: number): HeistRecord | null {
  let best: HeistRecord | null = null;
  for (const r of records) {
    if (r.tier !== tier || r.assisted) continue;
    if (best === null || r.score > best.score) best = r;
  }
  return best;
}

/** 1234567 -> "1,234,567" (locale-independent, so tests and screenshots match). */
export function formatScore(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface RunReport {
  readonly summary: RunSummary;
  readonly metrics: HeistMetrics;
  readonly score: Score;
  readonly record: HeistRecord;
}

/** Everything the result screen and the save need from a finished run. */
export function evaluateRun(sim: Simulation, mode: HeistMode, finishedAt: number): RunReport {
  const summary = summarize(sim);
  const metrics = metricsFromSim(sim);
  const score = computeScore(scoreInputFromSummary(summary));
  return {
    summary,
    metrics,
    score,
    record: buildRecord(summary, metrics, score, mode, finishedAt),
  };
}

const OUTCOME_VALUES: readonly (Outcome | null)[] = ['escaped', 'timeout', 'caught', null];
const RECORD_NUMBERS = [
  'finishedAt',
  'tier',
  'score',
  'heat',
  'bumps',
  'laserHits',
  'deviationAvg',
  'extraMoves',
  'idleMs',
  'executeUsedMs',
  'executeLimitMs',
  'glimpseUsedMs',
  'glimpseMs',
  'peeksUsed',
] as const;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ratioOrNull = (v: unknown): boolean => v === null || (finite(v) && v >= 0 && v <= 1);

/** Validates untyped data (saved history, imports) as a HeistRecord. */
export function isHeistRecord(value: unknown): value is HeistRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Record<keyof HeistRecord, unknown>>;
  if (typeof v.id !== 'string' || v.id.length === 0 || v.id.length > 64) return false;
  if (typeof v.seed !== 'string' || typeof v.assisted !== 'boolean') return false;
  if (!HEIST_MODES.includes(v.mode as HeistMode)) return false;
  if (!OUTCOME_VALUES.includes(v.outcome as Outcome | null)) return false;
  if (v.stars !== 0 && v.stars !== 1 && v.stars !== 2 && v.stars !== 3) return false;
  if (!RECORD_NUMBERS.every((k) => finite(v[k]))) return false;
  if (!ratioOrNull(v.accuracy)) return false;
  if (!(v.medianDecisionMs === null || finite(v.medianDecisionMs))) return false;
  return Array.isArray(v.accuracyByMinute) && (v.accuracyByMinute as unknown[]).every(ratioOrNull);
}
