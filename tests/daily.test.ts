import { describe, expect, it } from 'vitest';
import { dailySeed, utcDayKey } from '../src/logic/daily';

describe('Daily Heist seed', () => {
  it('uses the UTC calendar date', () => {
    expect(utcDayKey(new Date(Date.UTC(2026, 11, 11, 23, 59, 59)))).toBe('2026-12-11');
    expect(utcDayKey(new Date(Date.UTC(2026, 0, 2, 0, 0, 0)))).toBe('2026-01-02');
  });

  it('is the same all day for everyone, whatever their time zone', () => {
    const morning = new Date(Date.UTC(2026, 11, 11, 0, 0, 1));
    const night = new Date(Date.UTC(2026, 11, 11, 23, 59, 59));
    // Sydney, 9:55 PM AEDT on 11 Dec 2026 is 10:55 UTC on the same day.
    const sydney = new Date('2026-12-11T21:55:00+11:00');
    expect(dailySeed(morning)).toBe(dailySeed(night));
    expect(dailySeed(sydney)).toBe(dailySeed(night));
  });

  it('changes at UTC midnight and is a valid seed', () => {
    const before = new Date(Date.UTC(2026, 11, 11, 23, 59, 59));
    const after = new Date(Date.UTC(2026, 11, 12, 0, 0, 0));
    expect(dailySeed(before)).not.toBe(dailySeed(after));
    expect(dailySeed(after)).toMatch(/^[a-z0-9]{6}$/);
  });
});
