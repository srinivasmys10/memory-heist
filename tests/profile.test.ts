import { describe, expect, it } from 'vitest';
import { SAVE } from '../src/config/constants';
import { METRICS, MAX_TIER, PEEK } from '../src/config/tiers';
import {
  DEFAULT_SETTINGS,
  applyResult,
  compareProfiles,
  mergeProfiles,
  newProfile,
  sanitizeName,
  sanitizeProfile,
  sanitizeRoot,
  streakOf,
  type DailyEntry,
  type ProfileSave,
} from '../src/logic/profile';
import type { HeistRecord } from '../src/logic/scoring';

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

const opts = (day = '2027-01-15', playMs = 20_000) => ({ now: NOW, dayKey: day, playMs });

describe('sanitizing', () => {
  it('cleans names', () => {
    expect(sanitizeName('  Sam   the\tThief ')).toBe('Sam the Thief');
    expect(sanitizeName('a\u0000b')).toBe('ab');
    expect(sanitizeName('')).toBe(SAVE.defaultName);
    expect(sanitizeName(42)).toBe(SAVE.defaultName);
    expect(Array.from(sanitizeName('🦊'.repeat(30)))).toHaveLength(SAVE.nameMaxLength);
  });

  it('fixes every bad field but keeps the good ones', () => {
    const good = newProfile('p1', 'Sam', { shape: 'star', color: 2 }, NOW);
    const messy = {
      ...good,
      avatar: { shape: 'blob', color: 99 },
      settings: { controlScheme: 'joystick', haptics: 'yes', handedness: 'left' },
      currentTier: 99,
      unlockedTier: -4,
      history: [rec(), { junk: true }, rec({ id: 'r0', finishedAt: NOW - 5 })],
      peekCharges: 1e9,
      lastSeed: { seed: 'NOT VALID!', tier: 3 },
      activeRun: { mode: 'new', snapshot: { version: 7 } },
    };
    const p = sanitizeProfile(messy, NOW);
    expect(p).not.toBeNull();
    if (p === null) return;
    expect(p.name).toBe('Sam');
    expect(p.avatar).toEqual({ shape: 'circle', color: 5 });
    expect(p.settings).toEqual({ ...DEFAULT_SETTINGS, handedness: 'left' });
    expect(p.currentTier).toBe(MAX_TIER);
    expect(p.unlockedTier).toBe(MAX_TIER);
    expect(p.history.map((r) => r.id)).toEqual(['r0', 'r1']);
    expect(p.peekCharges).toBe(SAVE.peekChargesMax);
    expect(p.lastSeed).toBeNull();
    expect(p.activeRun).toBeNull();
  });

  it('rejects things that are not profiles, and dedupes/caps the root', () => {
    expect(sanitizeProfile(null, NOW)).toBeNull();
    expect(sanitizeProfile({ name: 'no id' }, NOW)).toBeNull();
    expect(sanitizeProfile({ id: 'has spaces' }, NOW)).toBeNull();
    const ps = ['a', 'b', 'a', 'c', 'd', 'e'].map((id) =>
      newProfile(id, id, { shape: 'circle', color: 0 }, NOW),
    );
    const root = sanitizeRoot({ version: 1, activeProfileId: 'zzz', profiles: ps }, NOW);
    expect(root.profiles.map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(root.activeProfileId).toBe('a');
    expect(sanitizeRoot('garbage', NOW).profiles).toEqual([]);
  });
});

describe('applyResult', () => {
  const base = newProfile('p1', 'Sam', { shape: 'circle', color: 0 }, NOW - 1000);

  it('records history, totals, tiers and the last seed; clears the active run', () => {
    const { profile, newBest, previous } = applyResult(base, rec({ tier: 3 }), opts());
    expect(profile.history).toHaveLength(1);
    expect(profile.heistsPlayed).toBe(1);
    expect(profile.totalPlayMs).toBe(20_000);
    // A replay of another tier unlocks the next one but never moves the Continue tier.
    expect(profile.currentTier).toBe(1);
    expect(profile.unlockedTier).toBe(4);
    expect(profile.lastSeed).toEqual({ seed: 'abc123', tier: 3 });
    expect(profile.activeRun).toBeNull();
    expect(newBest).toBe(true);
    expect(previous).toBeNull();
    const failed = applyResult(
      profile,
      rec({ id: 'r2', tier: 4, outcome: 'caught', stars: 0 }),
      opts(),
    ).profile;
    expect(failed.currentTier).toBe(1);
    expect(failed.unlockedTier).toBe(4);
  });

  it('moves the Continue tier by adaptive difficulty', () => {
    let out = applyResult(base, rec({ id: 'a' }), opts());
    out = applyResult(out.profile, rec({ id: 'b' }), opts());
    expect(out.tier).toMatchObject({ from: 1, to: 1, change: 'hold' });
    out = applyResult(out.profile, rec({ id: 'c' }), opts());
    expect(out.tier).toEqual({ from: 1, to: 2, change: 'up', reason: 'clean-run' });
    expect(out.profile.currentTier).toBe(2);
    out = applyResult(out.profile, rec({ id: 'd', tier: 2, outcome: 'caught', stars: 0 }), opts());
    out = applyResult(out.profile, rec({ id: 'e', tier: 2, outcome: 'timeout', stars: 0 }), opts());
    expect(out.tier.change).toBe('down');
    expect(out.profile.currentTier).toBe(1);
    expect(out.profile.unlockedTier).toBe(2);
  });

  it('earns Peek charges for 3-star escapes and the Daily Heist', () => {
    expect(base.peekCharges).toBe(PEEK.startingCharges);
    let out = applyResult(base, rec({ id: 'p1', stars: 3 }), opts());
    expect(out.peeksEarned).toBe(PEEK.perThreeStars);
    out = applyResult(out.profile, rec({ id: 'p2', stars: 2 }), opts());
    expect(out.peeksEarned).toBe(0);
    out = applyResult(out.profile, rec({ id: 'p3', stars: 3, mode: 'daily' }), opts('2027-02-01'));
    expect(out.peeksEarned).toBe(PEEK.perThreeStars + PEEK.perDailyEscape);
    expect(out.profile.peekCharges).toBe(
      PEEK.startingCharges + 2 * PEEK.perThreeStars + PEEK.perDailyEscape,
    );
  });

  it('fills fields added after a record was saved (old saves keep their history)', () => {
    const { peeksUsed: _drop, ...old } = rec({ id: 'old1' });
    void _drop;
    const p = sanitizeProfile({ ...base, history: [old] }, NOW);
    expect(p?.history).toHaveLength(1);
    expect(p?.history[0]?.peeksUsed).toBe(0);
  });

  it('keeps personal bests per tier, excluding assisted runs and failures', () => {
    let p = applyResult(base, rec({ id: 'a', score: 1200 }), opts()).profile;
    p = applyResult(p, rec({ id: 'b', score: 1600, assisted: true }), opts()).profile;
    p = applyResult(p, rec({ id: 'c', score: 1700, outcome: 'timeout' }), opts()).profile;
    let out = applyResult(p, rec({ id: 'd', score: 1100 }), opts());
    expect(out.newBest).toBe(false);
    expect(out.profile.bests['1']?.score).toBe(1200);
    out = applyResult(out.profile, rec({ id: 'e', score: 1300 }), opts());
    expect(out.newBest).toBe(true);
    expect(out.profile.bests['1']?.recordId).toBe('e');
  });

  it('caps history at the limit, oldest dropped', () => {
    let p: ProfileSave = base;
    for (let i = 0; i < METRICS.historyLimit + 3; i++)
      p = applyResult(p, rec({ id: `r${i}`, finishedAt: NOW + i }), opts()).profile;
    expect(p.history).toHaveLength(METRICS.historyLimit);
    expect(p.history[0]?.id).toBe('r3');
    expect(p.heistsPlayed).toBe(METRICS.historyLimit + 3);
  });

  it('scores one Daily Heist per UTC day and counts the streak', () => {
    let out = applyResult(base, rec({ id: 'd1', mode: 'daily' }), opts('2027-01-10'));
    expect(out.dailyScored).toBe(true);
    out = applyResult(
      out.profile,
      rec({ id: 'd1b', mode: 'daily', score: 9999 }),
      opts('2027-01-10'),
    );
    expect(out.dailyScored).toBe(false);
    expect(out.profile.daily.entries).toHaveLength(1);
    expect(out.profile.daily.entries[0]?.score).toBe(1500);
    out = applyResult(out.profile, rec({ id: 'd2', mode: 'daily' }), opts('2027-01-11'));
    out = applyResult(out.profile, rec({ id: 'd3', mode: 'daily' }), opts('2027-01-12'));
    expect(out.profile.daily.streak).toBe(3);
    out = applyResult(out.profile, rec({ id: 'd4', mode: 'daily' }), opts('2027-01-14'));
    expect(out.profile.daily.streak).toBe(1);
    expect(out.profile.daily.bestStreak).toBe(3);
  });

  it('streakOf counts consecutive days from the newest entry', () => {
    const e = (day: string): DailyEntry => ({
      day,
      seed: 'aaaaaa',
      score: 1,
      stars: 1,
      outcome: 'escaped',
    });
    expect(streakOf([])).toBe(0);
    expect(streakOf([e('2027-02-27'), e('2027-02-28'), e('2027-03-01')])).toBe(3);
    expect(streakOf([e('2027-01-01'), e('2027-01-03')])).toBe(1);
  });
});

describe('mergeProfiles', () => {
  const avatar = { shape: 'circle', color: 0 } as const;
  const day = (d: string, score: number): DailyEntry => ({
    day: d,
    seed: 'bbbbbb',
    score,
    stars: 2,
    outcome: 'escaped',
  });
  const phone: ProfileSave = {
    ...newProfile('phone', 'Sam', avatar, NOW - 50_000),
    currentTier: 5,
    unlockedTier: 6,
    history: [rec({ id: 'a', finishedAt: NOW - 30 }), rec({ id: 'shared', finishedAt: NOW - 20 })],
    bests: {
      '3': { score: 1400, stars: 3, accuracy: 1, executeUsedMs: 1, finishedAt: 1, recordId: 'a' },
    },
    daily: {
      entries: [day('2027-01-01', 900), day('2027-01-02', 900)],
      streak: 2,
      bestStreak: 2,
      lastDay: '2027-01-02',
    },
    peekCharges: 2,
    cosmetics: ['hat'],
    totalPlayMs: 1000,
    heistsPlayed: 40,
  };
  const laptop: ProfileSave = {
    ...newProfile('laptop', 'Sammy', { shape: 'star', color: 3 }, NOW - 90_000),
    lastPlayedAt: NOW,
    currentTier: 7,
    unlockedTier: 7,
    history: [rec({ id: 'shared', finishedAt: NOW - 20 }), rec({ id: 'b', finishedAt: NOW - 10 })],
    bests: {
      '3': { score: 1200, stars: 2, accuracy: 0.9, executeUsedMs: 1, finishedAt: 2, recordId: 'x' },
      '5': { score: 1800, stars: 3, accuracy: 1, executeUsedMs: 1, finishedAt: 3, recordId: 'b' },
    },
    daily: {
      entries: [day('2027-01-02', 1200), day('2027-01-03', 800)],
      streak: 2,
      bestStreak: 5,
      lastDay: '2027-01-03',
    },
    peekCharges: 1,
    cosmetics: ['cape'],
    lastSeed: { seed: 'cccccc', tier: 7 },
    totalPlayMs: 5000,
    heistsPlayed: 12,
  };

  it('keeps the best of each, and local identity', () => {
    const m = mergeProfiles(phone, laptop);
    expect(m.id).toBe('phone');
    expect(m.name).toBe('Sam');
    expect(m.avatar).toEqual(avatar);
    expect(m.createdAt).toBe(NOW - 90_000);
    expect(m.currentTier).toBe(7);
    expect(m.unlockedTier).toBe(7);
    expect(m.history.map((r) => r.id)).toEqual(['a', 'shared', 'b']);
    expect(m.bests['3']?.score).toBe(1400);
    expect(m.bests['5']?.score).toBe(1800);
    expect(m.daily.entries.map((e) => [e.day, e.score])).toEqual([
      ['2027-01-01', 900],
      ['2027-01-02', 1200],
      ['2027-01-03', 800],
    ]);
    expect(m.daily.streak).toBe(3);
    expect(m.daily.bestStreak).toBe(5);
    expect(m.peekCharges).toBe(2);
    expect(m.cosmetics).toEqual(['hat', 'cape']);
    expect(m.lastSeed).toEqual({ seed: 'cccccc', tier: 7 });
    expect(m.totalPlayMs).toBe(5000);
    expect(m.heistsPlayed).toBe(40);
  });

  it('is idempotent: merging the same save twice changes nothing more', () => {
    const once = mergeProfiles(phone, laptop);
    expect(mergeProfiles(once, laptop)).toEqual(once);
    expect(mergeProfiles(phone, phone)).toEqual(phone);
  });

  it('gives the same progress either way round', () => {
    const ab = mergeProfiles(phone, laptop);
    const ba = mergeProfiles(laptop, phone);
    for (const key of [
      'currentTier',
      'unlockedTier',
      'history',
      'bests',
      'peekCharges',
      'heistsPlayed',
    ] as const) {
      expect(ab[key]).toEqual(ba[key]);
    }
    expect(ab.daily.entries).toEqual(ba.daily.entries);
  });
});

describe('compareProfiles', () => {
  const base = newProfile('a', 'Ada', { shape: 'circle', color: 0 }, NOW);

  it('reports totals, shared days and best scores per tier', () => {
    const mine: ProfileSave = {
      ...base,
      heistsPlayed: 4,
      bests: {
        '1': {
          score: 1000,
          stars: 2,
          accuracy: 0.8,
          executeUsedMs: 9000,
          finishedAt: NOW,
          recordId: 'x',
        },
        '2': {
          score: 2000,
          stars: 3,
          accuracy: 1,
          executeUsedMs: 8000,
          finishedAt: NOW,
          recordId: 'y',
        },
      },
      daily: {
        entries: [
          { day: '2027-01-01', seed: 'aaaaaa', score: 100, stars: 1, outcome: 'escaped' },
          { day: '2027-01-02', seed: 'bbbbbb', score: 200, stars: 2, outcome: 'escaped' },
        ],
        streak: 2,
        bestStreak: 2,
        lastDay: '2027-01-02',
      },
    };
    const theirs: ProfileSave = {
      ...newProfile('b', 'Bo', { shape: 'star', color: 1 }, NOW),
      heistsPlayed: 7,
      bests: {
        '2': {
          score: 2500,
          stars: 3,
          accuracy: 1,
          executeUsedMs: 7000,
          finishedAt: NOW,
          recordId: 'z',
        },
        '3': {
          score: 500,
          stars: 1,
          accuracy: 0.5,
          executeUsedMs: 9000,
          finishedAt: NOW,
          recordId: 'w',
        },
      },
      daily: {
        entries: [{ day: '2027-01-02', seed: 'bbbbbb', score: 200, stars: 2, outcome: 'escaped' }],
        streak: 1,
        bestStreak: 1,
        lastDay: '2027-01-02',
      },
    };
    const c = compareProfiles(mine, theirs);
    expect(c.name).toBe('Ada');
    expect(c.otherName).toBe('Bo');
    expect(c.mineHeists).toBe(4);
    expect(c.theirHeists).toBe(7);
    expect(c.mineDays).toBe(2);
    expect(c.theirDays).toBe(1);
    expect(c.sharedDays).toBe(1);
    expect(c.tiers.map((t) => t.tier)).toEqual([1, 2, 3]);
    expect(c.tiers.find((t) => t.tier === 2)).toEqual({ tier: 2, mine: 2000, theirs: 2500 });
    expect(c.tiers.find((t) => t.tier === 1)?.theirs).toBeNull();
  });
});
