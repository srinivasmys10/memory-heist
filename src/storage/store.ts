/**
 * Save storage: one versioned JSON document under STORAGE_KEY in localStorage, with an
 * in-memory fallback when storage is unavailable (private mode, blocked cookies, full quota).
 *
 * Reads never throw and never silently destroy data: an unreadable or newer-version save is
 * copied to a backup key before a fresh save starts. All game state changes go through here;
 * scenes never touch localStorage directly.
 */
import { SAVE, STORAGE_KEY, type HeistMode } from '../config/constants';
import { MAX_TIER, clampTier } from '../config/tiers';
import { utcDayKey } from '../logic/daily';
import { appBus } from '../logic/events';
import { GENERATOR_VERSION } from '../logic/generator';
import { migrate } from '../logic/migrate';
import {
  DEFAULT_SETTINGS,
  applyResult,
  emptyRoot,
  mergeProfiles,
  newProfile,
  sanitizeAvatar,
  sanitizeName,
  sanitizeRoot,
  sanitizeSettings,
  type ActiveRun,
  type ApplyOutcome,
  type Avatar,
  type BestEntry,
  type DailyEntry,
  type ProfileSave,
  type SaveRoot,
  type Settings,
} from '../logic/profile';
import {
  exportProfile,
  parseImport,
  type ExportBundle,
  type ImportResult,
} from '../logic/saveCodec';
import type { HeistRecord } from '../logic/scoring';
import type { SimSnapshot } from '../logic/simulation';

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class MemoryBackend implements StorageBackend {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  keys(): string[] {
    return [...this.map.keys()];
  }
}

export type LoadIssue = 'unreadable' | 'newer';
export type ImportMode = 'merge' | 'replace' | 'new';

export interface StoreOptions {
  readonly backend: StorageBackend;
  /** False when backed by memory only (progress ends with the tab). */
  readonly persistent: boolean;
  readonly now?: () => number;
  readonly randomId?: () => string;
  /** navigator.storage.persist(), injected so tests can observe it. */
  readonly requestPersist?: () => Promise<boolean>;
}

function defaultId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const BACKUP_PREFIX = `${STORAGE_KEY}:backup:`;

export class SaveStore {
  readonly persistent: boolean;
  /** Why the stored save could not be used at startup (it was backed up), or null. */
  readonly loadIssue: LoadIssue | null;
  /** An interrupted heist from an older game version was discarded at startup. */
  droppedStaleRun = false;
  private root: SaveRoot;
  private readonly backend: StorageBackend;
  private readonly now: () => number;
  private readonly randomId: () => string;
  private readonly requestPersist: (() => Promise<boolean>) | undefined;
  private writeWarned = false;
  private readonly frozen: boolean;

  constructor(options: StoreOptions) {
    this.backend = options.backend;
    this.persistent = options.persistent;
    this.now = options.now ?? Date.now;
    this.randomId = options.randomId ?? defaultId;
    this.requestPersist = options.requestPersist;
    const { root, issue } = this.load();
    this.root = root;
    this.loadIssue = issue;
    // A newer game version wrote this save (e.g. an old cached copy is running): never write
    // over it. This session plays from memory until the page reloads into the new version.
    this.frozen = issue === 'newer';
    this.dropStaleRuns();
  }

  // ------------------------------------------------------------------ load / write

  private load(): { root: SaveRoot; issue: LoadIssue | null } {
    let raw: string | null;
    try {
      raw = this.backend.getItem(STORAGE_KEY);
    } catch {
      return { root: emptyRoot(), issue: null };
    }
    if (raw === null) return { root: emptyRoot(), issue: null };
    try {
      const parsed: unknown = JSON.parse(raw);
      const migrated = migrate(parsed);
      if (migrated.ok) return { root: sanitizeRoot(migrated.data, this.now()), issue: null };
      this.backup(raw);
      return { root: emptyRoot(), issue: migrated.reason === 'newer' ? 'newer' : 'unreadable' };
    } catch {
      this.backup(raw);
      return { root: emptyRoot(), issue: 'unreadable' };
    }
  }

  private backup(raw: string): void {
    try {
      this.backend.setItem(`${BACKUP_PREFIX}${this.now()}`, raw);
    } catch {
      // Nowhere to keep it; the original stays in place until the first successful write.
    }
  }

  private dropStaleRuns(): void {
    let changed = false;
    const profiles = this.root.profiles.map((p) => {
      if (p.activeRun === null || p.activeRun.generatorVersion === GENERATOR_VERSION) return p;
      changed = true;
      return { ...p, activeRun: null };
    });
    if (!changed) return;
    this.droppedStaleRun = true;
    this.root = { ...this.root, profiles };
    this.write();
  }

  /** False when this session will not be saved (no storage, or a newer save is protected). */
  get saving(): boolean {
    return this.persistent && !this.frozen;
  }

  private write(): void {
    if (this.frozen) return;
    try {
      this.backend.setItem(STORAGE_KEY, JSON.stringify(this.root));
    } catch {
      if (this.writeWarned) return;
      this.writeWarned = true;
      appBus.emit('ui:toast', {
        message:
          "Progress couldn't be saved (storage full or blocked). Use Profile, Export save to keep it.",
        durationMs: 8000,
      });
    }
  }

  private setRoot(root: SaveRoot): void {
    this.root = root;
    this.write();
  }

  private updateActive(fn: (p: ProfileSave) => ProfileSave): ProfileSave | null {
    const active = this.activeProfile;
    if (active === null) return null;
    const next = fn(active);
    this.setRoot({
      ...this.root,
      profiles: this.root.profiles.map((p) => (p.id === active.id ? next : p)),
    });
    return next;
  }

  /** The raw stored document (tests, diagnostics). */
  get snapshotRoot(): SaveRoot {
    return this.root;
  }

  // ------------------------------------------------------------------ profiles

  get profiles(): readonly ProfileSave[] {
    return this.root.profiles;
  }

  get activeProfile(): ProfileSave | null {
    return this.root.profiles.find((p) => p.id === this.root.activeProfileId) ?? null;
  }

  get canAddProfile(): boolean {
    return this.root.profiles.length < SAVE.maxProfiles;
  }

  private uniqueId(): string {
    let id = this.randomId();
    while (this.root.profiles.some((p) => p.id === id)) id = this.randomId();
    return id;
  }

  /** Creates and selects a profile. Null when the device already has the maximum. */
  createProfile(name: string, avatar: Avatar): ProfileSave | null {
    if (!this.canAddProfile) return null;
    const profile = newProfile(this.uniqueId(), name, avatar, this.now());
    this.setRoot({
      ...this.root,
      profiles: [...this.root.profiles, profile],
      activeProfileId: profile.id,
    });
    appBus.emit('settings:changed', profile.settings);
    return profile;
  }

  selectProfile(id: string): boolean {
    if (!this.root.profiles.some((p) => p.id === id)) return false;
    this.setRoot({ ...this.root, activeProfileId: id });
    appBus.emit('settings:changed', this.settings);
    return true;
  }

  editProfile(id: string, name: string, avatar: Avatar): boolean {
    if (!this.root.profiles.some((p) => p.id === id)) return false;
    const n = sanitizeName(name);
    const a = sanitizeAvatar(avatar);
    this.setRoot({
      ...this.root,
      profiles: this.root.profiles.map((p) => (p.id === id ? { ...p, name: n, avatar: a } : p)),
    });
    return true;
  }

  deleteProfile(id: string): boolean {
    if (!this.root.profiles.some((p) => p.id === id)) return false;
    const profiles = this.root.profiles.filter((p) => p.id !== id);
    const activeProfileId =
      this.root.activeProfileId === id ? (profiles[0]?.id ?? null) : this.root.activeProfileId;
    this.setRoot({ ...this.root, profiles, activeProfileId });
    return true;
  }

  /** Erases every profile on this device. */
  resetAll(): void {
    this.setRoot(emptyRoot());
  }

  // ------------------------------------------------------------------ settings

  get settings(): Settings {
    return this.activeProfile?.settings ?? DEFAULT_SETTINGS;
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const next = sanitizeSettings({ ...this.settings, ...patch });
    this.updateActive((p) => ({ ...p, settings: next }));
    appBus.emit('settings:changed', next);
    return next;
  }

  // ------------------------------------------------------------------ progress

  get currentTier(): number {
    return this.activeProfile?.currentTier ?? 1;
  }

  /** Highest tier that may be played (all tiers in development builds). */
  unlockedTier(devUnlockAll = false): number {
    return devUnlockAll ? MAX_TIER : (this.activeProfile?.unlockedTier ?? 1);
  }

  recentResults(): readonly HeistRecord[] {
    return this.activeProfile?.history ?? [];
  }

  best(tier: number): BestEntry | null {
    return this.activeProfile?.bests[String(clampTier(tier))] ?? null;
  }

  get activeRun(): ActiveRun | null {
    return this.activeProfile?.activeRun ?? null;
  }

  get peekCharges(): number {
    return this.activeProfile?.peekCharges ?? 0;
  }

  /** Spent the moment a peek is used (so quitting never refunds it). */
  spendPeek(): void {
    if (this.peekCharges <= 0) return;
    this.updateActive((p) => ({ ...p, peekCharges: Math.max(0, p.peekCharges - 1) }));
  }

  /** Today's scored Daily Heist entry (UTC day), or null if not played yet. */
  todayDaily(): DailyEntry | null {
    const day = utcDayKey(new Date(this.now()));
    return this.activeProfile?.daily.entries.find((e) => e.day === day) ?? null;
  }

  saveActiveRun(mode: HeistMode, snapshot: SimSnapshot): void {
    const run: ActiveRun = {
      mode,
      snapshot,
      savedAt: this.now(),
      generatorVersion: GENERATOR_VERSION,
    };
    this.updateActive((p) => ({ ...p, activeRun: run }));
  }

  clearActiveRun(): void {
    if (this.activeRun === null) return;
    this.updateActive((p) => ({ ...p, activeRun: null }));
  }

  /** Records a finished heist (clears the in-progress run in the same write). */
  completeRun(record: HeistRecord, playMs: number): ApplyOutcome | null {
    const active = this.activeProfile;
    if (active === null) return null;
    const now = this.now();
    const outcome = applyResult(active, record, { now, dayKey: utcDayKey(new Date(now)), playMs });
    const persistNow = !this.root.persistRequested && this.requestPersist !== undefined;
    this.setRoot({
      ...this.root,
      persistRequested: this.root.persistRequested || persistNow,
      profiles: this.root.profiles.map((p) => (p.id === active.id ? outcome.profile : p)),
    });
    if (persistNow) {
      this.requestPersist?.().catch(() => {
        // Best effort only: some browsers decline or do not support it.
      });
    }
    return outcome;
  }

  // ------------------------------------------------------------------ export / import

  exportActive(): ExportBundle | null {
    const active = this.activeProfile;
    return active === null ? null : exportProfile(active, this.now());
  }

  /** Validates without changing anything. */
  previewImport(text: string): ImportResult {
    return parseImport(text, this.now());
  }

  /**
   * Applies a validated import to the active profile (merge / replace) or as a new profile.
   * Returns false (and changes nothing) if the mode is not possible.
   */
  applyImport(incoming: ProfileSave, mode: ImportMode): boolean {
    if (mode === 'new') {
      if (!this.canAddProfile) return false;
      const profile: ProfileSave = { ...incoming, id: this.uniqueId(), activeRun: null };
      this.setRoot({
        ...this.root,
        profiles: [...this.root.profiles, profile],
        activeProfileId: profile.id,
      });
      return true;
    }
    const active = this.activeProfile;
    if (active === null) return false;
    const next: ProfileSave =
      mode === 'merge'
        ? mergeProfiles(active, incoming)
        : { ...incoming, id: active.id, activeRun: null };
    this.setRoot({
      ...this.root,
      profiles: this.root.profiles.map((p) => (p.id === active.id ? next : p)),
    });
    if (mode === 'replace') appBus.emit('settings:changed', next.settings);
    return true;
  }
}

// ---------------------------------------------------------------- app singleton

let store = new SaveStore({ backend: new MemoryBackend(), persistent: false });

/** Uses localStorage if it really works (write probe), else memory. */
export function browserBackend(): { backend: StorageBackend; persistent: boolean } {
  try {
    const ls = window.localStorage;
    const probe = `${STORAGE_KEY}:probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return { backend: ls, persistent: true };
  } catch {
    return { backend: new MemoryBackend(), persistent: false };
  }
}

export function initStore(options: StoreOptions): SaveStore {
  store = new SaveStore(options);
  return store;
}

export function getStore(): SaveStore {
  return store;
}

// Convenience wrappers used by scenes.
export function getSettings(): Settings {
  return store.settings;
}

export function updateSettings(patch: Partial<Settings>): Settings {
  return store.updateSettings(patch);
}
