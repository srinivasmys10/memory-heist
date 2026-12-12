/**
 * Daily Heist: one seed per UTC calendar day, identical for every player.
 * (Scored-attempt tracking and streaks arrive with profiles, M7/M8.)
 */
import { hashString, seedFromNumber } from './rng';

/** 'YYYY-MM-DD' in UTC. */
export function utcDayKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dailySeed(date: Date): string {
  return seedFromNumber(hashString(`memory-heist:daily:${utcDayKey(date)}`));
}

const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since 1970-01-01 for a 'YYYY-MM-DD' key, or null if malformed. */
export function dayNumber(key: string): number | null {
  const m = DAY_KEY.exec(key);
  if (m === null) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!Number.isFinite(ms) || utcDayKey(new Date(ms)) !== key) return null;
  return Math.round(ms / 86_400_000);
}
