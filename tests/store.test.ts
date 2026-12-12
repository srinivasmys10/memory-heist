import { describe, expect, it } from 'vitest';
import { STORAGE_KEY } from '../src/config/constants';
import { generateHeist } from '../src/logic/generator';
import * as saveCodec from '../src/logic/saveCodec';
import { evaluateRun } from '../src/logic/scoring';
import { Simulation } from '../src/logic/simulation';
import { BACKUP_PREFIX, MemoryBackend, SaveStore, type StorageBackend } from '../src/storage/store';
import { playActions, tickTime, toExecute } from './helpers';

const NOW = Date.UTC(2027, 0, 15, 12);
let counter = 0;
const ids = (): string => `id${counter++}`;

function open(
  backend: StorageBackend,
  extra: Partial<ConstructorParameters<typeof SaveStore>[0]> = {},
): SaveStore {
  return new SaveStore({ backend, persistent: true, now: () => NOW, randomId: ids, ...extra });
}

function finishHeist(store: SaveStore, seed: string, tier: number): void {
  const h = generateHeist(seed, tier);
  const sim = new Simulation(h);
  toExecute(sim);
  playActions(sim, h.optimal.actions);
  store.completeRun(evaluateRun(sim, 'new', NOW).record, sim.state.timeMs);
}

/** A backend whose writes can be made to fail (full quota). */
class FlakyBackend extends MemoryBackend {
  failWrites = false;
  override setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('QuotaExceededError');
    super.setItem(key, value);
  }
}

describe('profiles', () => {
  it('creates up to 4 profiles, selects, renames and deletes them', () => {
    const s = open(new MemoryBackend());
    expect(s.activeProfile).toBeNull();
    const a = s.createProfile('Ana', { shape: 'star', color: 1 });
    expect(s.activeProfile?.id).toBe(a?.id);
    s.createProfile('Ben', { shape: 'square', color: 2 });
    s.createProfile('Cy', { shape: 'square', color: 2 });
    s.createProfile('Di', { shape: 'square', color: 2 });
    expect(s.canAddProfile).toBe(false);
    expect(s.createProfile('Ed', { shape: 'circle', color: 0 })).toBeNull();
    expect(s.selectProfile(a?.id ?? '')).toBe(true);
    expect(s.editProfile(a?.id ?? '', '  Ana B  ', { shape: 'hexagon', color: 4 })).toBe(true);
    expect(s.activeProfile?.name).toBe('Ana B');
    expect(s.deleteProfile(a?.id ?? '')).toBe(true);
    expect(s.profiles).toHaveLength(3);
    expect(s.activeProfile?.name).toBe('Ben');
    expect(s.selectProfile('nope')).toBe(false);
  });
});

describe('persistence (close and reopen the browser)', () => {
  it('returns to the same profile with all progress intact', () => {
    const backend = new MemoryBackend();
    const first = open(backend);
    first.createProfile('Other', { shape: 'circle', color: 0 });
    const me = first.createProfile('Sam', { shape: 'diamond', color: 3 });
    first.updateSettings({ controlScheme: 'swipe', handedness: 'left' });
    finishHeist(first, 'keep01', 1);
    finishHeist(first, 'keep02', 1);
    finishHeist(first, 'keep03', 1); // three clean escapes: adaptive raise to tier 2
    finishHeist(first, 'keep04', 4); // a replay: unlocks 5, Continue stays

    const reopened = open(backend);
    expect(reopened.activeProfile?.id).toBe(me?.id);
    expect(reopened.activeProfile).toEqual(first.activeProfile);
    expect(reopened.settings.controlScheme).toBe('swipe');
    expect(reopened.recentResults()).toHaveLength(4);
    expect(reopened.currentTier).toBe(2);
    expect(reopened.unlockedTier()).toBe(5);
    expect(reopened.best(1)?.stars).toBe(3);
    expect(reopened.profiles).toHaveLength(2);
  });

  it('resumes an interrupted heist exactly (phase, tick, position, Heat, time left, seed)', () => {
    const backend = new MemoryBackend();
    const store = open(backend);
    store.createProfile('Sam', { shape: 'circle', color: 0 });
    const h = generateHeist('resum1', 9);
    const sim = new Simulation(h);
    toExecute(sim);
    playActions(sim, h.optimal.actions.slice(0, 9));
    sim.apply({ t: tickTime(sim, 9), kind: 'move', dir: 'up' }); // maybe a bump: part of the state too
    sim.advance(sim.state.timeMs + 777);
    store.saveActiveRun('daily', sim.snapshot()); // e.g. on visibilitychange / pagehide

    const reopened = open(backend);
    const run = reopened.activeRun;
    expect(run).not.toBeNull();
    if (run === null) return;
    expect(run.mode).toBe('daily');
    const restored = Simulation.restore(run.snapshot);
    expect(restored.heist.seed).toBe('resum1');
    expect(restored.state).toEqual(sim.state);
    expect(restored.remainingMs).toBe(sim.remainingMs);
    expect(restored.path).toEqual(sim.path);
    expect(restored.heatLog).toEqual(sim.heatLog);
  });

  it('finishing a heist clears the interrupted run in the same write, and asks for persistent storage once', () => {
    let asked = 0;
    const backend = new MemoryBackend();
    const store = open(backend, {
      requestPersist: () => {
        asked++;
        return Promise.resolve(true);
      },
    });
    store.createProfile('Sam', { shape: 'circle', color: 0 });
    store.saveActiveRun('new', new Simulation(generateHeist('clear1', 1)).snapshot());
    expect(open(backend).activeRun).not.toBeNull();
    finishHeist(store, 'clear1', 1);
    finishHeist(store, 'clear2', 2);
    expect(open(backend).activeRun).toBeNull();
    expect(asked).toBe(1);
    expect(open(backend).snapshotRoot.persistRequested).toBe(true);
  });

  it('drops an interrupted run saved by a different generator version', () => {
    const backend = new MemoryBackend();
    const store = open(backend);
    store.createProfile('Sam', { shape: 'circle', color: 0 });
    store.saveActiveRun('new', new Simulation(generateHeist('stale1', 1)).snapshot());
    const raw = JSON.parse(backend.getItem(STORAGE_KEY) ?? '{}') as {
      profiles: { activeRun: { generatorVersion: number } }[];
    };
    const run = raw.profiles[0]?.activeRun;
    if (run !== undefined) run.generatorVersion = 999;
    backend.setItem(STORAGE_KEY, JSON.stringify(raw));
    const reopened = open(backend);
    expect(reopened.droppedStaleRun).toBe(true);
    expect(reopened.activeRun).toBeNull();
    expect(reopened.profiles).toHaveLength(1);
  });
});

describe('damaged storage never loses data silently', () => {
  it('backs up an unreadable save before starting fresh', () => {
    const backend = new MemoryBackend();
    backend.setItem(STORAGE_KEY, '{"version":1,"profiles":[{"id":"x"'); // truncated
    const s = open(backend);
    expect(s.loadIssue).toBe('unreadable');
    expect(s.profiles).toHaveLength(0);
    expect(backend.getItem(`${BACKUP_PREFIX}${NOW}`)).toBe('{"version":1,"profiles":[{"id":"x"');
  });

  it('never writes over a save from a newer version (old cached app)', () => {
    const backend = new MemoryBackend();
    const future = JSON.stringify({ version: 99, profiles: [] });
    backend.setItem(STORAGE_KEY, future);
    const s = open(backend);
    expect(s.loadIssue).toBe('newer');
    expect(s.saving).toBe(false);
    s.createProfile('Temp', { shape: 'circle', color: 0 });
    finishHeist(s, 'old001', 1);
    expect(s.activeProfile?.heistsPlayed).toBe(1); // still playable, in memory
    expect(backend.getItem(STORAGE_KEY)).toBe(future);
    expect(backend.getItem(`${BACKUP_PREFIX}${NOW}`)).toBe(future);
  });

  it('keeps playing in memory when writes fail', () => {
    const backend = new FlakyBackend();
    const s = open(backend);
    backend.failWrites = true;
    expect(() => s.createProfile('Sam', { shape: 'circle', color: 0 })).not.toThrow();
    expect(s.activeProfile?.name).toBe('Sam');
    finishHeist(s, 'flaky1', 1);
    expect(s.recentResults()).toHaveLength(1);
  });

  it('a throwing backend on read gives a fresh in-memory start', () => {
    const backend: StorageBackend = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(open(backend).profiles).toEqual([]);
  });
});

describe('peeks and the Daily Heist', () => {
  it("spends Peek charges immediately and reports today's Daily entry", () => {
    const store = open(new MemoryBackend());
    store.createProfile('Sam', { shape: 'circle', color: 0 });
    const start = store.peekCharges;
    store.spendPeek();
    expect(store.peekCharges).toBe(start - 1);
    expect(store.todayDaily()).toBeNull();
    const h = generateHeist('daily1', 5);
    const sim = new Simulation(h);
    toExecute(sim);
    playActions(sim, h.optimal.actions);
    store.completeRun(evaluateRun(sim, 'daily', NOW).record, 1000);
    expect(store.todayDaily()?.seed).toBe('daily1');
  });
});

describe('export / import between devices', () => {
  function device(name: string): { backend: MemoryBackend; store: SaveStore } {
    const backend = new MemoryBackend();
    const store = open(backend);
    store.createProfile(name, { shape: 'circle', color: 0 });
    return { backend, store };
  }

  it('a code and a file exported on one device import on another, in Replace and Merge', () => {
    const phone = device('Sam');
    finishHeist(phone.store, 'exp001', 3);
    finishHeist(phone.store, 'exp002', 4);
    const bundle = phone.store.exportActive();
    expect(bundle).not.toBeNull();
    if (bundle === null) return;
    expect(bundle.fileName).toBe('memory-heist-sam-2027-01-15.json');

    for (const text of [bundle.code, bundle.file]) {
      // Replace.
      const laptop = device('Laptop Sam');
      finishHeist(laptop.store, 'lap001', 1);
      const preview = laptop.store.previewImport(text);
      expect(preview.ok).toBe(true);
      if (!preview.ok) return;
      expect(preview.summary).toMatchObject({
        name: 'Sam',
        tier: 1,
        unlockedTier: 5,
        heistsPlayed: 2,
      });
      laptop.store.applyImport(preview.profile, 'replace');
      expect(laptop.store.activeProfile?.history.map((r) => r.seed)).toEqual(['exp001', 'exp002']);
      expect(laptop.store.activeProfile?.name).toBe('Sam');
      expect(open(laptop.backend).activeProfile?.heistsPlayed).toBe(2);

      // Merge.
      const tablet = device('Tab');
      finishHeist(tablet.store, 'tab001', 1);
      const p2 = tablet.store.previewImport(text);
      if (!p2.ok) throw new Error(p2.message);
      tablet.store.applyImport(p2.profile, 'merge');
      const merged = open(tablet.backend).activeProfile;
      expect(merged?.name).toBe('Tab');
      expect(merged?.history.map((r) => r.seed).sort()).toEqual(['exp001', 'exp002', 'tab001']);
      expect(merged?.unlockedTier).toBe(5);
      expect(merged?.heistsPlayed).toBe(3); // never fewer than the merged history
    }
  });

  it('imports as a new profile when there is room', () => {
    const phone = device('Sam');
    const code = phone.store.exportActive()?.code ?? '';
    const other = device('Ana');
    const p = other.store.previewImport(code);
    if (!p.ok) throw new Error(p.message);
    expect(other.store.applyImport(p.profile, 'new')).toBe(true);
    expect(other.store.profiles.map((x) => x.name)).toEqual(['Ana', 'Sam']);
    expect(new Set(other.store.profiles.map((x) => x.id)).size).toBe(2);
  });

  it('rejects corrupted or tampered saves with a clear message and never overwrites data', () => {
    const phone = device('Sam');
    finishHeist(phone.store, 'tamp01', 2);
    const bundle = phone.store.exportActive();
    if (bundle === null) throw new Error('no export');
    const target = device('Keep me');
    finishHeist(target.store, 'mine01', 1);
    const before = target.backend.getItem(STORAGE_KEY);

    const editedFile = bundle.file.replace('"heistsPlayed": 1', '"heistsPlayed": 999');
    expect(editedFile).not.toBe(bundle.file);
    const midCode = Math.floor(bundle.code.length / 2);
    const cases: [string, string][] = [
      [bundle.code.slice(0, -12), 'corrupt'],
      [
        bundle.code.slice(0, midCode) +
          (bundle.code[midCode] === 'A' ? 'B' : 'A') +
          bundle.code.slice(midCode + 1),
        '',
      ],
      [editedFile, 'checksum'],
      ['{"format":"memory-heist-save"', 'corrupt'],
      ['{"hello":"world"}', 'format'],
      ['just some text', 'format'],
      ['', 'empty'],
    ];
    for (const [text, error] of cases) {
      const result = target.store.previewImport(text);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      if (error !== '') expect(result.error).toBe(error);
      expect(result.message.length).toBeGreaterThan(20);
    }
    expect(target.backend.getItem(STORAGE_KEY)).toBe(before);
    expect(target.store.activeProfile?.name).toBe('Keep me');
  });

  it('rejects a save made by a newer version', () => {
    const phone = device('Sam');
    const file = JSON.parse(phone.store.exportActive()?.file ?? '{}') as Record<string, unknown>;
    const { checksum: _drop, ...rest } = file;
    void _drop;
    const future = { ...rest, schema: 99 };
    // Re-sign it so only the version is wrong.
    const { crc32Hex, stableStringify } = saveCodec;
    const signed = JSON.stringify({ ...future, checksum: crc32Hex(stableStringify(future)) });
    const result = phone.store.previewImport(signed);
    expect(result).toMatchObject({ ok: false, error: 'newer' });
  });
});
