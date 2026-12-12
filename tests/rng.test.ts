import { describe, expect, it } from 'vitest';
import {
  hashString,
  heistRng,
  mulberry32,
  normalizeSeed,
  pick,
  randInt,
  seedFromNumber,
  shuffle,
} from '../src/logic/rng';

describe('mulberry32', () => {
  it('matches the reference mulberry32 sequence', () => {
    const rng = mulberry32(12345);
    expect([rng(), rng(), rng(), rng(), rng()]).toEqual([
      0.9797282677609473, 0.3067522644996643, 0.484205421525985, 0.817934412509203,
      0.5094283693470061,
    ]);
  });

  it('is deterministic for the same seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i++) expect(a()).toBe(b());
  });

  it('differs between seeds', () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const same = Array.from({ length: 20 }, () => a() === b()).filter(Boolean).length;
    expect(same).toBeLessThan(2);
  });

  it('stays within [0, 1)', () => {
    const rng = mulberry32(0xdeadbeef);
    for (let i = 0; i < 10000; i++) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('randInt', () => {
  it('covers the inclusive range and never leaves it', () => {
    const rng = mulberry32(7);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const value = randInt(rng, 2, 5);
      expect(value).toBeGreaterThanOrEqual(2);
      expect(value).toBeLessThanOrEqual(5);
      seen.add(value);
    }
    expect([...seen].sort((x, y) => x - y)).toEqual([2, 3, 4, 5]);
  });
});

describe('hashString', () => {
  it('matches FNV-1a reference values', () => {
    expect(hashString('')).toBe(2166136261);
    expect(hashString('a')).toBe(3826002220);
  });

  it('is stable', () => {
    expect(hashString('memory-heist')).toBe(hashString('memory-heist'));
    expect(hashString('memory-heist')).not.toBe(hashString('memory-heisT'));
  });
});

describe('seeds', () => {
  it('normalises valid seeds and rejects invalid ones', () => {
    expect(normalizeSeed(' AbC123 ')).toBe('abc123');
    expect(normalizeSeed('')).toBeNull();
    expect(normalizeSeed('abc-123')).toBeNull();
    expect(normalizeSeed('a'.repeat(13))).toBeNull();
  });

  it('formats numbers as 6-character base-36 seeds', () => {
    expect(seedFromNumber(0)).toBe('000000');
    expect(seedFromNumber(35)).toBe('00000z');
    for (const n of [1, 123456789, 0xffffffff, -1]) {
      expect(seedFromNumber(n)).toMatch(/^[a-z0-9]{6}$/);
    }
  });

  it('gives each (seed, tier) its own stream', () => {
    const a = heistRng('abc123', 4);
    const b = heistRng('abc123', 4);
    const c = heistRng('abc123', 5);
    const first = a();
    expect(first).toBe(b());
    expect(first).not.toBe(c());
  });
});

describe('shuffle / pick', () => {
  it('is deterministic and keeps every element', () => {
    const one = shuffle(mulberry32(9), [1, 2, 3, 4, 5, 6, 7, 8]);
    const two = shuffle(mulberry32(9), [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(one).toEqual(two);
    expect([...one].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('pick() throws on an empty list', () => {
    expect(() => pick(mulberry32(1), [])).toThrow();
    expect(pick(mulberry32(1), ['only'])).toBe('only');
  });
});
