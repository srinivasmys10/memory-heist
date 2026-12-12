import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate, type Migration } from '../src/logic/migrate';
import { SAVE_VERSION } from '../src/logic/profile';

describe('migrate', () => {
  it('passes a current save through unchanged', () => {
    const save = {
      version: SAVE_VERSION,
      activeProfileId: 'a',
      profiles: [],
      persistRequested: false,
    };
    expect(migrate(save)).toEqual({ ok: true, data: save, from: SAVE_VERSION });
    expect(Object.keys(MIGRATIONS)).toHaveLength(0); // v1 is the first shipped schema
  });

  it('treats a save without a version as version 1', () => {
    expect(migrate({ profiles: [] })).toMatchObject({ ok: true, from: 1 });
  });

  it('runs a chain of migrations in order, without mutating the input', () => {
    // A hypothetical future: v2 renames `profiles` to `players`, v3 adds `theme`.
    const chain: Record<number, Migration> = {
      1: (d) => {
        const { profiles, ...rest } = d;
        return { ...rest, players: profiles };
      },
      2: (d) => ({ ...d, theme: 'noir' }),
    };
    const v1 = { version: 1, profiles: [{ id: 'p' }] };
    const result = migrate(v1, chain, 3);
    expect(result).toEqual({
      ok: true,
      from: 1,
      data: { version: 3, players: [{ id: 'p' }], theme: 'noir' },
    });
    expect(v1).toEqual({ version: 1, profiles: [{ id: 'p' }] });
    expect(migrate({ version: 2, players: [] }, chain, 3)).toEqual({
      ok: true,
      from: 2,
      data: { version: 3, players: [], theme: 'noir' },
    });
  });

  it('refuses saves from a newer version, malformed versions and gaps in the chain', () => {
    expect(migrate({ version: SAVE_VERSION + 1 })).toEqual({
      ok: false,
      reason: 'newer',
      version: SAVE_VERSION + 1,
    });
    expect(migrate({ version: 'one' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(migrate({ version: 0 })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(migrate([1, 2])).toMatchObject({ ok: false, reason: 'invalid' });
    expect(migrate(null)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(migrate({ version: 1 }, {}, 2)).toEqual({
      ok: false,
      reason: 'no-migration',
      version: 1,
    });
  });
});
