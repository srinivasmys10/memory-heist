import { describe, expect, it } from 'vitest';
import { SCORING, TIERS } from '../src/config/tiers';
import { generateHeist } from '../src/logic/generator';
import { metricsFromSim } from '../src/logic/metrics';
import {
  bestOf,
  buildRecord,
  computeScore,
  formatScore,
  scoreInputFromSummary,
  type ScoreInput,
} from '../src/logic/scoring';
import { Simulation, summarize } from '../src/logic/simulation';
import { playActions, toExecute } from './helpers';

const base: ScoreInput = {
  outcome: 'escaped',
  lootCollected: 1,
  lootTotal: 1,
  heat: 0,
  bumps: 0,
  executeUsedMs: 20_000,
  executeLimitMs: 50_000, // 60% left
  glimpseUsedMs: 5_000,
  baseGlimpseMs: 10_000, // 50% early
};

describe('computeScore', () => {
  it('adds completion, loot, speed and early-ready bonuses', () => {
    const s = computeScore(base);
    expect(s.parts).toEqual({
      completion: 1000,
      loot: 250,
      speed: 180,
      ready: 100,
      bumpPenalty: 0,
      heatPenalty: 0,
    });
    expect(s.total).toBe(1530);
    expect(s.max).toBe(1750);
    expect(s.stars).toBe(3);
    expect(s.speedEligible).toBe(true);
  });

  it('speed and early-ready bonuses only apply to Heat-free escapes', () => {
    const hot = computeScore({ ...base, heat: 1 });
    expect(hot.parts.speed).toBe(0);
    expect(hot.parts.ready).toBe(0);
    expect(hot.total).toBe(1000 + 250 - SCORING.heatPenalty);
    expect(hot.stars).toBe(1);
    const timeout = computeScore({ ...base, outcome: 'timeout', lootCollected: 1 });
    expect(timeout.parts.completion).toBe(0);
    expect(timeout.parts.speed + timeout.parts.ready).toBe(0);
    expect(timeout.total).toBe(250);
    expect(timeout.stars).toBe(0);
  });

  it('each bump shrinks the speed bonuses', () => {
    expect(computeScore({ ...base, bumps: 1 }).parts).toMatchObject({
      speed: 135,
      ready: 75,
      bumpPenalty: 75,
    });
    expect(computeScore({ ...base, bumps: 4 }).parts).toMatchObject({ speed: 0, ready: 0 });
  });

  it('accuracy beats speed: a fast run with bumps scores below a slow clean one', () => {
    const fastSloppy = computeScore({ ...base, executeUsedMs: 5_000, glimpseUsedMs: 0, bumps: 4 });
    const slowClean = computeScore({ ...base, executeUsedMs: 35_000, glimpseUsedMs: 10_000 });
    expect(slowClean.total).toBeGreaterThan(fastSloppy.total);
    expect(slowClean.stars).toBeGreaterThanOrEqual(fastSloppy.stars);
  });

  it('awards stars by thresholds', () => {
    const slow = { ...base, executeUsedMs: 35_000, glimpseUsedMs: 10_000 }; // 1340 / 1750
    expect(computeScore(slow).stars).toBe(2);
    expect(computeScore({ ...slow, bumps: 1 }).stars).toBe(2); // 1250 + 68 - 75 = 1243 (0.71)
    expect(computeScore({ ...slow, bumps: 2 }).stars).toBe(1); // 1250 + 45 - 150 = 1145 (0.65)
    // 3 stars need zero Heat even when the score ratio is high enough.
    const lenient = { ...SCORING, heatPenalty: 0, starRatios: [0.5, 0.6] as const };
    expect(computeScore({ ...base, heat: 1 }, lenient).ratio).toBeGreaterThan(0.6);
    expect(computeScore({ ...base, heat: 1 }, lenient).stars).toBe(2);
    expect(computeScore(base, lenient).stars).toBe(3);
  });

  it('never goes below zero, and caps bonuses at their maximum', () => {
    expect(
      computeScore({ ...base, outcome: 'caught', lootCollected: 0, heat: 3, bumps: 10 }).total,
    ).toBe(0);
    const instant = computeScore({ ...base, executeUsedMs: 0, glimpseUsedMs: 0 });
    expect(instant.total).toBe(instant.max);
    expect(computeScore({ ...base, executeUsedMs: 999_999 }).parts.speed).toBe(0);
  });

  it('extended glimpse never earns a bigger early bonus', () => {
    const s = computeScore({ ...base, glimpseUsedMs: 14_000, baseGlimpseMs: 10_000 });
    expect(s.parts.ready).toBe(0);
  });
});

describe('scoring a played heist', () => {
  it('the solver route with an instant ready earns 3 stars on every tier', () => {
    for (const t of TIERS) {
      const h = generateHeist('stars3', t.tier);
      const sim = new Simulation(h);
      toExecute(sim);
      playActions(sim, h.optimal.actions);
      const score = computeScore(scoreInputFromSummary(summarize(sim)));
      expect(score.stars).toBe(3);
      expect(score.ratio).toBeGreaterThan(0.85);
    }
  });

  it('builds a plain-data record, flagging assisted runs', () => {
    const h = generateHeist('record', 2);
    const sim = new Simulation(h, { glimpseMultiplier: 1.5 });
    toExecute(sim);
    playActions(sim, h.optimal.actions);
    const summary = summarize(sim);
    const record = buildRecord(
      summary,
      metricsFromSim(sim),
      computeScore(scoreInputFromSummary(summary)),
      'new',
      1_800_000_000_000,
    );
    expect(record.assisted).toBe(true);
    expect(record.outcome).toBe('escaped');
    expect(record.id).toBe(`${(1_800_000_000_000).toString(36)}-record-2`);
    expect(JSON.parse(JSON.stringify(record))).toEqual(record);
  });
});

describe('bestOf / formatScore', () => {
  it('picks the best unassisted record for a tier', () => {
    const mk = (
      tier: number,
      score: number,
      assisted = false,
    ): Parameters<typeof bestOf>[0][number] => {
      const h = generateHeist('best01', 1);
      const sim = new Simulation(h);
      const summary = summarize(sim);
      const r = buildRecord(
        summary,
        metricsFromSim(sim),
        computeScore(scoreInputFromSummary(summary)),
        'new',
        score,
      );
      return { ...r, tier, score, assisted };
    };
    const records = [mk(1, 900), mk(1, 1500, true), mk(1, 1200), mk(2, 2000)];
    expect(bestOf(records, 1)?.score).toBe(1200);
    expect(bestOf(records, 3)).toBeNull();
  });

  it('formats with thousands separators', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(950)).toBe('950');
    expect(formatScore(1530)).toBe('1,530');
    expect(formatScore(1234567.4)).toBe('1,234,567');
  });
});

describe('difficulty override records (G5)', () => {
  it('flags runs with a G5 override as assisted (not a best)', () => {
    const h = generateHeist('recordovr', 2);
    const sim = new Simulation(h, { glimpseMultiplier: 1, noGuards: true });
    toExecute(sim);
    playActions(sim, h.optimal.actions);
    const summary = summarize(sim);
    expect(summary.overridden).toBe(true);
    const record = buildRecord(
      summary,
      metricsFromSim(sim),
      computeScore(scoreInputFromSummary(summary)),
      'new',
      1_800_000_000_000,
    );
    expect(record.assisted).toBe(true);
    expect(bestOf([record], 2)).toBeNull();
  });
});
