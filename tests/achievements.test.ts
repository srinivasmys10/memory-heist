import { describe, expect, it } from 'vitest';
import { newProfile, type ProfileSave } from '../src/logic/profile';
import type { HeistRecord } from '../src/logic/scoring';
import { achievementsFor } from '../src/logic/achievements';

const NOW = 1_800_000_000_000;

function rec(over: Partial<HeistRecord> = {}): HeistRecord {
  return {
    id: 'r1',
    finishedAt: NOW,
    mode: 'new',
    seed: 'abc123',
    tier: 1,
    outcome: 'escaped',
    score: 1500,
    stars: 3,
    heat: 0,
    bumps: 0,
    laserHits: 0,
    accuracy: 1,
    accuracyByMinute: [1],
    deviationAvg: 0,
    extraMoves: 0,
    medianDecisionMs: 300,
    idleMs: 0,
    executeUsedMs: 10_000,
    executeLimitMs: 45_000,
    glimpseUsedMs: 2000,
    glimpseMs: 12_000,
    assisted: false,
    peeksUsed: 0,
    ...over,
  };
}

function profile(history: HeistRecord[]): ProfileSave {
  return { ...newProfile('p1', 'Sam', { shape: 'circle', color: 0 }, NOW), history };
}

describe('achievementsFor', () => {
  it('locks everything for an empty profile', () => {
    const a = achievementsFor(profile([]));
    expect(a.every((x) => !x.unlocked)).toBe(true);
  });

  it('unlocks first, escape and three-stars for a clean escape', () => {
    const a = achievementsFor(profile([rec()]));
    expect(a.map((x) => x.id)).toEqual([
      'first',
      'escape',
      'three-stars',
      'perfect',
      'daily-3',
      'peek-hunter',
      'ten-heists',
    ]);
    expect(a.slice(0, 4).every((x) => x.unlocked)).toBe(true);
    expect(a.slice(4).every((x) => !x.unlocked)).toBe(true);
  });

  it('locks perfect for an escape with heat or bumps', () => {
    const a = achievementsFor(profile([rec({ heat: 1, stars: 1 }), rec({ bumps: 2, stars: 1 })]));
    expect(a.find((x) => x.id === 'perfect')?.unlocked).toBe(false);
    expect(a.find((x) => x.id === 'three-stars')?.unlocked).toBe(false);
  });

  it('unlocks daily-3 and peek-hunter and ten-heists from totals', () => {
    const p = profile([rec({ id: 'r1' }), rec({ id: 'r2' }), rec({ id: 'r3' })]);
    const a = achievementsFor(p);
    expect(a.find((x) => x.id === 'ten-heists')?.unlocked).toBe(false);
    const withStreak = {
      ...p,
      daily: { entries: [], streak: 3, bestStreak: 3, lastDay: '2027-01-15' },
    };
    expect(achievementsFor(withStreak).find((x) => x.id === 'daily-3')?.unlocked).toBe(true);
    const peeks = { ...p, history: [rec({ peeksUsed: 3 }), rec({ id: 'r2', peeksUsed: 3 })] };
    expect(achievementsFor(peeks).find((x) => x.id === 'peek-hunter')?.unlocked).toBe(true);
  });
});
