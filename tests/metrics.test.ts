import { describe, expect, it } from 'vitest';
import { generateHeist } from '../src/logic/generator';
import { parseGrid, type Vec } from '../src/logic/grid';
import {
  computeMetrics,
  dailyTrend,
  heistTrend,
  median,
  metricsFromSim,
  recentDayKeys,
  type MetricsInput,
  type TrendRecord,
} from '../src/logic/metrics';
import { Simulation } from '../src/logic/simulation';
import { heistFromRows, playActions, tickTime, toExecute, v } from './helpers';

const LOOP = parseGrid(['#######', '#.....#', '#.###.#', '#.....#', '#######']);
const TOP: Vec[] = [v(1, 1), v(2, 1), v(3, 1), v(4, 1), v(5, 1)];

function input(over: Partial<MetricsInput> = {}): MetricsInput {
  return {
    grid: LOOP,
    optimalPath: TOP,
    optimalMoves: 4,
    trail: TOP,
    moves: 4,
    attemptTimesMs: [1000, 1500, 2000, 2500],
    bumpTimesMs: [],
    laserHitTimesMs: [],
    guardSpots: 0,
    executeStartMs: 0,
    endMs: 3000,
    executeLimitMs: 30000,
    glimpseUsedMs: 4000,
    glimpseMs: 10000,
    baseGlimpseMs: 10000,
    ...over,
  };
}

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('computeMetrics', () => {
  it('a clean run on the safe route', () => {
    const m = computeMetrics(input());
    expect(m.accuracy).toBe(1);
    expect(m.deviationAvg).toBe(0);
    expect(m.offRouteShare).toBe(0);
    expect(m.extraMoves).toBe(0);
    expect(m.medianDecisionMs).toBe(500);
    expect(m.firstMoveMs).toBe(1000);
    expect(m.idleMs).toBe(0);
    expect(m.executeUsedMs).toBe(3000);
    expect(m.timeRatio).toBeCloseTo(0.1, 9);
    expect(m.glimpseUsedRatio).toBeCloseTo(0.4, 9);
    expect(m.earlyReadyRatio).toBeCloseTo(0.6, 9);
  });

  it('memory accuracy counts wall bumps and laser hits per move attempt', () => {
    const m = computeMetrics(
      input({
        attemptTimesMs: [100, 200, 300, 400, 500, 600, 700, 800],
        bumpTimesMs: [300],
        laserHitTimesMs: [700],
      }),
    );
    expect(m.attempts).toBe(8);
    expect(m.bumps).toBe(1);
    expect(m.laserHits).toBe(1);
    expect(m.accuracy).toBe(0.75);
    expect(computeMetrics(input({ attemptTimesMs: [] })).accuracy).toBeNull();
    expect(
      computeMetrics(input({ attemptTimesMs: [100], bumpTimesMs: [100, 100, 100] })).accuracy,
    ).toBe(0);
  });

  it('measures deviation from the nearest tile of the safe route', () => {
    // Around the bottom of the loop instead of along the top.
    const bottom = [
      v(1, 1),
      v(1, 2),
      v(1, 3),
      v(2, 3),
      v(3, 3),
      v(4, 3),
      v(5, 3),
      v(5, 2),
      v(5, 1),
    ];
    const m = computeMetrics(input({ trail: bottom, moves: 8 }));
    expect(m.deviationAvg).toBe(2); // distances 1,2,3,4,3,2,1,0
    expect(m.offRouteShare).toBe(7 / 8);
    expect(m.extraMoves).toBe(4);
  });

  it('idle time is the excess of long gaps, including before the first and after the last move', () => {
    const m = computeMetrics(input({ attemptTimesMs: [3000, 3500, 9000], endMs: 12000 }));
    // gaps: 3000, 500, 5500, 3000 -> excess over 2000: 1000 + 0 + 3500 + 1000
    expect(m.idleMs).toBe(5500);
    expect(m.medianDecisionMs).toBe(3000); // (500 + 5500) / 2
  });

  it('tracks accuracy per minute and per half (did focus hold?)', () => {
    const attempts = [10_000, 20_000, 30_000, 70_000, 80_000, 90_000, 100_000, 110_000];
    const m = computeMetrics(
      input({
        attemptTimesMs: attempts,
        bumpTimesMs: [80_000, 100_000],
        endMs: 120_000,
        executeLimitMs: 150_000,
      }),
    );
    expect(m.accuracyByMinute).toEqual([1, 0.6]);
    expect(m.focus[0]).toBe(1);
    expect(m.focus[1]).toBe(0.6);
    expect(m.accuracy).toBe(0.75);
  });

  it('never rewards an extended glimpse with a bigger early-ready share', () => {
    const m = computeMetrics(input({ glimpseMs: 15000, glimpseUsedMs: 12000 }));
    expect(m.earlyReadyRatio).toBe(0);
    expect(m.glimpseUsedRatio).toBeCloseTo(0.8, 9);
  });
});

describe('metricsFromSim', () => {
  it('reads a played heist: bumps, timings and route', () => {
    const h = heistFromRows(['#########', '#S..L..E#', '#########'], {}, 3);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    sim.apply({ t: tickTime(sim, 0), kind: 'move', dir: 'up' }); // wall
    for (let k = 1; k <= 6; k++) sim.apply({ t: tickTime(sim, k), kind: 'move', dir: 'right' });
    expect(sim.state.outcome).toBe('escaped');
    const m = metricsFromSim(sim);
    expect(m.attempts).toBe(7);
    expect(m.bumps).toBe(1);
    expect(m.accuracy).toBeCloseTo(6 / 7, 9);
    expect(m.deviationAvg).toBe(0);
    expect(m.medianDecisionMs).toBe(h.config.tickMs);
    expect(m.firstMoveMs).toBe(tickTime(sim, 0) - start);
    expect(m.glimpseUsedRatio).toBe(0);
    expect(m.earlyReadyRatio).toBe(1);
  });

  it('the solver route gives perfect accuracy and no deviation', () => {
    for (const tier of [3, 8, 12]) {
      const h = generateHeist('metric', tier);
      const sim = new Simulation(h);
      toExecute(sim);
      playActions(sim, h.optimal.actions);
      const m = metricsFromSim(sim);
      expect(m.accuracy).toBe(1);
      expect(m.deviationAvg).toBe(0);
      expect(m.extraMoves).toBe(0);
      expect(m.laserHits + m.guardSpots).toBe(0);
    }
  });
});

describe('trends (Stats screen)', () => {
  const DAY = 86_400_000;
  const NOW = Date.UTC(2027, 2, 14, 15); // 14 Mar 2027 15:00 UTC
  const r = (
    id: string,
    at: number,
    accuracy: number | null,
    decision: number | null,
  ): TrendRecord => ({
    id,
    finishedAt: at,
    accuracy,
    medianDecisionMs: decision,
  });

  it('lists the last 14 calendar days, oldest first', () => {
    const keys = recentDayKeys(NOW, 14, true);
    expect(keys).toHaveLength(14);
    expect(keys[0]).toBe('2027-03-01');
    expect(keys[13]).toBe('2027-03-14');
    expect(recentDayKeys(Date.UTC(2027, 2, 2), 3, true)).toEqual([
      '2027-02-28',
      '2027-03-01',
      '2027-03-02',
    ]);
  });

  it('averages accuracy and takes the median decision time per day; empty days are gaps', () => {
    const history = [
      r('old', NOW - 20 * DAY, 0.1, 9000), // outside the window
      r('a', NOW - 2 * DAY, 0.8, 400),
      r('b', NOW - 2 * DAY + 3600_000, 1, 600),
      r('c', NOW - 2 * DAY + 7200_000, null, 1000),
      r('d', NOW, 0.5, null),
    ];
    const t = dailyTrend(history, NOW, 14, true);
    expect(t).toHaveLength(14);
    const twoDaysAgo = t[11];
    expect(twoDaysAgo?.heists).toBe(3);
    expect(twoDaysAgo?.accuracy).toBeCloseTo(0.9, 9);
    expect(twoDaysAgo?.decisionMs).toBe(600);
    expect(t[13]).toMatchObject({ heists: 1, accuracy: 0.5, decisionMs: null });
    expect(t[0]).toMatchObject({ heists: 0, accuracy: null, decisionMs: null });
    expect(t.reduce((n, p) => n + p.heists, 0)).toBe(4);
  });

  it('per-heist trend keeps the last N heists in order', () => {
    const history = Array.from({ length: 30 }, (_, i) =>
      r(`h${i}`, NOW - (30 - i) * 1000, i / 30, 300 + i),
    );
    const t = heistTrend(history, 20);
    expect(t).toHaveLength(20);
    expect(t[0]?.key).toBe('h10');
    expect(t[19]).toMatchObject({ key: 'h29', heists: 1, decisionMs: 329 });
  });
});
