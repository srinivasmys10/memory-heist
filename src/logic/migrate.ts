/**
 * Save schema migrations. `MIGRATIONS[n]` upgrades a version-n save to version n+1; `migrate`
 * runs them in order up to SAVE_VERSION. Migrations receive a deep copy and must be pure.
 *
 * The schema is at version 1 (the first shipped format), so the registry is empty today.
 * Adding a field with a safe default does not need a migration: sanitizeProfile fills it in.
 * Renaming, moving or re-encoding data does: bump SAVE_VERSION and add MIGRATIONS[1].
 */
import { SAVE_VERSION } from './profile';

export type SaveData = Record<string, unknown>;
export type Migration = (data: SaveData) => SaveData;

export const MIGRATIONS: Readonly<Record<number, Migration>> = {};

export type MigrateResult =
  | { readonly ok: true; readonly data: SaveData; readonly from: number }
  | {
      readonly ok: false;
      readonly reason: 'invalid' | 'newer' | 'no-migration';
      readonly version: number | null;
    };

export function migrate(
  raw: unknown,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
  target: number = SAVE_VERSION,
): MigrateResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return { ok: false, reason: 'invalid', version: null };
  const declared = (raw as SaveData)['version'];
  // Missing version: the pre-versioned shape is treated as version 1.
  const from = declared === undefined ? 1 : declared;
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 1)
    return { ok: false, reason: 'invalid', version: null };
  if (from > target) return { ok: false, reason: 'newer', version: from };
  let data = JSON.parse(JSON.stringify(raw)) as SaveData;
  for (let v = from; v < target; v++) {
    const step = migrations[v];
    if (step === undefined) return { ok: false, reason: 'no-migration', version: v };
    data = { ...step(data), version: v + 1 };
  }
  return { ok: true, data: { ...data, version: target }, from };
}
