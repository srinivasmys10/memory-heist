/**
 * Achievements: read-only badges derived from a profile's data.
 * Pure: no DOM, no store. The Stats scene renders the result.
 */
import type { ProfileSave } from './profile';

export interface Achievement {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly unlocked: boolean;
}

/** Derive the full list (unlocked and locked, in a stable order). */
export function achievementsFor(p: ProfileSave): Achievement[] {
  const records = p.history;
  const escaped = records.filter((r) => r.outcome === 'escaped');
  const perfect = escaped.filter((r) => r.outcome === 'escaped' && r.heat === 0 && r.bumps === 0);
  const peeks = records.reduce((n, r) => n + Math.max(0, r.peeksUsed), 0);
  const checks: readonly (readonly [string, string, string, boolean])[] = [
    ['first', 'First heist', `${records.length} heists played`, records.length > 0],
    [
      'escape',
      'Getting out',
      `${escaped.length} escape${escaped.length === 1 ? '' : 's'}`,
      escaped.length > 0,
    ],
    ['three-stars', 'Three stars', 'any 3-star escape', records.some((r) => r.stars === 3)],
    ['perfect', 'Perfect run', 'an escape with 0 Heat and 0 bumps', perfect.length > 0],
    ['daily-3', 'Daily streak 3', `streak ${p.daily.streak}`, p.daily.streak >= 3],
    ['peek-hunter', 'Peek enthusiast', `${peeks} peeks used`, peeks >= 5],
    ['ten-heists', 'Ten heists', `${p.heistsPlayed} heists played`, p.heistsPlayed >= 10],
  ];
  return checks.map(([id, label, detail, unlocked]) => ({ id, label, detail, unlocked }));
}
