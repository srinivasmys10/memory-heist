/**
 * Player profiles and the save schema (pure). The storage adapter (storage/store.ts) loads,
 * migrates (migrate.ts), sanitises and persists these shapes; nothing here touches the DOM.
 *
 * Reads are lenient: every field is validated and falls back to a safe default, so one bad
 * value never costs the player their progress.
 */
import { HEIST_MODES, SAVE, SOUND, type HeistMode } from '../config/constants';
import { AVATAR_COLORS } from '../config/palette';
import { ASSISTS, MAX_TIER, METRICS, PEEK, clampTier } from '../config/tiers';
import { nextTier, type TierDecision } from './adaptive';
import { dayNumber } from './daily';
import { normalizeSeed } from './rng';
import { isHeistRecord, type HeistRecord, type Stars } from './scoring';
import { isSimSnapshot, type Outcome, type SimSnapshot } from './simulation';

// ---------------------------------------------------------------- settings

export const CONTROL_SCHEMES = ['dpad', 'swipe'] as const;
export type ControlScheme = (typeof CONTROL_SCHEMES)[number];

export const HANDEDNESS = ['right', 'left'] as const;
export type Handedness = (typeof HANDEDNESS)[number];

/** 'auto' follows the tier default (on for tiers 1-5). */
export const CUE_MODES = ['auto', 'on', 'off'] as const;
export type CueMode = (typeof CUE_MODES)[number];

/** 'system' follows prefers-reduced-motion. */
export const MOTION_MODES = ['system', 'on', 'off'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

export interface Settings {
  /** Touch movement: on-screen D-pad, or swipe anywhere. Keyboard and mouse always work. */
  readonly controlScheme: ControlScheme;
  /** 'left' mirrors the HUD (D-pad on the left). */
  readonly handedness: Handedness;
  readonly haptics: boolean;
  /** Footstep ripple + vignette pulse when a guard is near. */
  readonly awarenessCues: CueMode;
  readonly soundOn: boolean;
  /** 0..1 */
  readonly masterVolume: number;
  readonly reducedMotion: MotionMode;
  readonly highContrast: boolean;
  readonly colorBlind: boolean;
  /** Extended-glimpse multiplier: one of ASSISTS.glimpseMultipliers (1 = off). */
  readonly glimpseAssist: number;
  /** Show the safest-route overlay (G1) and its Heat marks during a heist. */
  readonly showSafeRoute: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  controlScheme: 'dpad',
  handedness: 'right',
  haptics: true,
  awarenessCues: 'auto',
  soundOn: true,
  masterVolume: SOUND.defaultVolume,
  reducedMotion: 'system',
  highContrast: false,
  colorBlind: false,
  glimpseAssist: 1,
  showSafeRoute: false,
};

export function cuesEnabled(settings: Settings, tierDefault: boolean): boolean {
  return settings.awarenessCues === 'auto' ? tierDefault : settings.awarenessCues === 'on';
}

// ---------------------------------------------------------------- schema

export const SAVE_VERSION = 1;

export const AVATAR_SHAPES = [
  'circle',
  'square',
  'diamond',
  'triangle',
  'hexagon',
  'star',
] as const;
export type AvatarShape = (typeof AVATAR_SHAPES)[number];

export interface Avatar {
  readonly shape: AvatarShape;
  /** Index into AVATAR_COLORS. */
  readonly color: number;
}

export const DEFAULT_AVATAR: Avatar = { shape: 'circle', color: 0 };

export interface BestEntry {
  readonly score: number;
  readonly stars: Stars;
  readonly accuracy: number | null;
  readonly executeUsedMs: number;
  readonly finishedAt: number;
  readonly recordId: string;
}

export interface DailyEntry {
  /** 'YYYY-MM-DD' (UTC). */
  readonly day: string;
  readonly seed: string;
  readonly score: number;
  readonly stars: Stars;
  readonly outcome: Outcome | null;
}

export interface DailyState {
  /** One scored attempt per UTC day, oldest first. */
  readonly entries: readonly DailyEntry[];
  /** Consecutive UTC days with a Daily Heist attempt, ending at `lastDay`. */
  readonly streak: number;
  readonly bestStreak: number;
  readonly lastDay: string | null;
}

/** An interrupted heist: enough to rebuild it exactly (see Simulation.restore). */
export interface ActiveRun {
  readonly mode: HeistMode;
  readonly snapshot: SimSnapshot;
  readonly savedAt: number;
  readonly generatorVersion: number;
}

export interface ProfileSave {
  readonly id: string;
  readonly name: string;
  readonly avatar: Avatar;
  readonly createdAt: number;
  readonly lastPlayedAt: number;
  readonly settings: Settings;
  /** Where "Continue" starts. */
  readonly currentTier: number;
  /** Tiers 1..unlockedTier can be replayed freely. */
  readonly unlockedTier: number;
  /** Last METRICS.historyLimit results, oldest first. */
  readonly history: readonly HeistRecord[];
  /** Personal best per tier (unassisted runs only), keyed by tier number. */
  readonly bests: Readonly<Record<string, BestEntry>>;
  readonly daily: DailyState;
  readonly peekCharges: number;
  readonly cosmetics: readonly string[];
  readonly lastSeed: { readonly seed: string; readonly tier: number } | null;
  readonly totalPlayMs: number;
  readonly heistsPlayed: number;
  readonly activeRun: ActiveRun | null;
}

export interface SaveRoot {
  readonly version: number;
  readonly activeProfileId: string | null;
  readonly profiles: readonly ProfileSave[];
  /** navigator.storage.persist() has been asked for (after the first completed heist). */
  readonly persistRequested: boolean;
}

export const EMPTY_DAILY: DailyState = { entries: [], streak: 0, bestStreak: 0, lastDay: null };

export function emptyRoot(): SaveRoot {
  return { version: SAVE_VERSION, activeProfileId: null, profiles: [], persistRequested: false };
}

export function newProfile(id: string, name: string, avatar: Avatar, now: number): ProfileSave {
  return {
    id,
    name: sanitizeName(name),
    avatar: sanitizeAvatar(avatar),
    createdAt: now,
    lastPlayedAt: now,
    settings: DEFAULT_SETTINGS,
    currentTier: 1,
    unlockedTier: 1,
    history: [],
    bests: {},
    daily: EMPTY_DAILY,
    peekCharges: PEEK.startingCharges,
    cosmetics: [],
    lastSeed: null,
    totalPlayMs: 0,
    heistsPlayed: 0,
    activeRun: null,
  };
}

// ---------------------------------------------------------------- sanitising (lenient reads)

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
  finite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const int = (v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number =>
  Math.round(num(v, fallback, min, max));
const oneOf = <T extends string>(v: unknown, values: readonly T[], fallback: T): T =>
  values.find((x) => x === v) ?? fallback;
const isStars = (v: unknown): v is Stars => v === 0 || v === 1 || v === 2 || v === 3;
const OUTCOMES: readonly (Outcome | null)[] = ['escaped', 'timeout', 'caught', null];

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return SAVE.defaultName;
  // Whitespace collapsed, control characters out, length capped by code points.
  const clean = raw.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim();
  const capped = Array.from(clean).slice(0, SAVE.nameMaxLength).join('').trim();
  return capped.length > 0 ? capped : SAVE.defaultName;
}

export function sanitizeAvatar(raw: unknown): Avatar {
  if (!isRec(raw)) return DEFAULT_AVATAR;
  return {
    shape: oneOf(raw['shape'], AVATAR_SHAPES, DEFAULT_AVATAR.shape),
    color: int(raw['color'], 0, 0, AVATAR_COLORS.length - 1),
  };
}

export function sanitizeSettings(raw: unknown): Settings {
  const r = isRec(raw) ? raw : {};
  const bool = (key: keyof Settings): boolean => {
    const v = r[key];
    const fallback = DEFAULT_SETTINGS[key];
    return typeof v === 'boolean' ? v : fallback === true;
  };
  const assists: readonly number[] = ASSISTS.glimpseMultipliers;
  const assist = r['glimpseAssist'];
  return {
    controlScheme: oneOf(r['controlScheme'], CONTROL_SCHEMES, DEFAULT_SETTINGS.controlScheme),
    handedness: oneOf(r['handedness'], HANDEDNESS, DEFAULT_SETTINGS.handedness),
    haptics: bool('haptics'),
    awarenessCues: oneOf(r['awarenessCues'], CUE_MODES, DEFAULT_SETTINGS.awarenessCues),
    soundOn: bool('soundOn'),
    masterVolume: num(r['masterVolume'], DEFAULT_SETTINGS.masterVolume, 0, 1),
    reducedMotion: oneOf(r['reducedMotion'], MOTION_MODES, DEFAULT_SETTINGS.reducedMotion),
    highContrast: bool('highContrast'),
    colorBlind: bool('colorBlind'),
    glimpseAssist: typeof assist === 'number' && assists.includes(assist) ? assist : 1,
    showSafeRoute: bool('showSafeRoute'),
  };
}

/** Fields added after a record was first saved get their safe default (no migration needed). */
function fillRecordDefaults(raw: unknown): unknown {
  if (!isRec(raw)) return raw;
  return raw['peeksUsed'] === undefined ? { ...raw, peeksUsed: 0 } : raw;
}

function sanitizeBest(raw: unknown): BestEntry | null {
  if (!isRec(raw) || !finite(raw['score']) || !isStars(raw['stars'])) return null;
  const accuracy = raw['accuracy'];
  return {
    score: Math.max(0, raw['score']),
    stars: raw['stars'],
    accuracy: finite(accuracy) ? Math.min(1, Math.max(0, accuracy)) : null,
    executeUsedMs: num(raw['executeUsedMs'], 0),
    finishedAt: num(raw['finishedAt'], 0),
    recordId: typeof raw['recordId'] === 'string' ? raw['recordId'] : '',
  };
}

function sanitizeBests(raw: unknown): Record<string, BestEntry> {
  const out: Record<string, BestEntry> = {};
  if (!isRec(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    const tier = Number(key);
    if (!Number.isInteger(tier) || clampTier(tier) !== tier) continue;
    const best = sanitizeBest(value);
    if (best !== null) out[String(tier)] = best;
  }
  return out;
}

function sanitizeDailyEntry(raw: unknown): DailyEntry | null {
  if (!isRec(raw) || typeof raw['day'] !== 'string' || dayNumber(raw['day']) === null) return null;
  const seed = typeof raw['seed'] === 'string' ? normalizeSeed(raw['seed']) : null;
  if (seed === null || !finite(raw['score']) || !isStars(raw['stars'])) return null;
  const outcome = OUTCOMES.includes(raw['outcome'] as Outcome | null)
    ? (raw['outcome'] as Outcome | null)
    : null;
  return { day: raw['day'], seed, score: Math.max(0, raw['score']), stars: raw['stars'], outcome };
}

/** Oldest first, one entry per day (first one wins), capped. */
function normalizeDailyEntries(entries: readonly DailyEntry[]): DailyEntry[] {
  const byDay = new Map<string, DailyEntry>();
  for (const e of entries) if (!byDay.has(e.day)) byDay.set(e.day, e);
  return [...byDay.values()]
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
    .slice(-SAVE.dailyHistoryLimit);
}

/** Current streak: consecutive days ending at the most recent entry. */
export function streakOf(entries: readonly DailyEntry[]): number {
  let streak = 0;
  let expected: number | null = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const day = dayNumber(entries[i]?.day ?? '');
    if (day === null) break;
    if (expected !== null && day !== expected) break;
    streak++;
    expected = day - 1;
  }
  return streak;
}

function sanitizeDaily(raw: unknown): DailyState {
  if (!isRec(raw)) return EMPTY_DAILY;
  const list = Array.isArray(raw['entries']) ? (raw['entries'] as unknown[]) : [];
  const entries = normalizeDailyEntries(
    list.map(sanitizeDailyEntry).filter((e): e is DailyEntry => e !== null),
  );
  const streak = Math.max(int(raw['streak'], 0), entries.length > 0 ? streakOf(entries) : 0);
  const lastDay = entries[entries.length - 1]?.day ?? null;
  return { entries, streak, bestStreak: Math.max(streak, int(raw['bestStreak'], 0)), lastDay };
}

function normalizeHistory(records: readonly HeistRecord[]): HeistRecord[] {
  const byId = new Map<string, HeistRecord>();
  for (const r of records) if (!byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()]
    .sort((a, b) => a.finishedAt - b.finishedAt)
    .slice(-METRICS.historyLimit);
}

function sanitizeActiveRun(raw: unknown): ActiveRun | null {
  if (!isRec(raw) || !isSimSnapshot(raw['snapshot'])) return null;
  return {
    mode: oneOf(raw['mode'], HEIST_MODES, 'new'),
    snapshot: raw['snapshot'],
    savedAt: num(raw['savedAt'], 0),
    generatorVersion: int(raw['generatorVersion'], 0),
  };
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

/** Lenient: fixes every field it can. Null only when it is not a profile at all (no valid id). */
export function sanitizeProfile(raw: unknown, now: number): ProfileSave | null {
  if (!isRec(raw) || typeof raw['id'] !== 'string' || !ID_PATTERN.test(raw['id'])) return null;
  const history = normalizeHistory(
    Array.isArray(raw['history'])
      ? (raw['history'] as unknown[]).map(fillRecordDefaults).filter(isHeistRecord)
      : [],
  );
  const currentTier = clampTier(num(raw['currentTier'], 1));
  const unlockedTier = Math.max(currentTier, clampTier(num(raw['unlockedTier'], 1)));
  const last = raw['lastSeed'];
  const lastSeedValue =
    isRec(last) && typeof last['seed'] === 'string' ? normalizeSeed(last['seed']) : null;
  const cosmetics = Array.isArray(raw['cosmetics'])
    ? [
        ...new Set(
          (raw['cosmetics'] as unknown[]).filter(
            (c): c is string => typeof c === 'string' && c.length <= 40,
          ),
        ),
      ].slice(0, SAVE.cosmeticsMax)
    : [];
  return {
    id: raw['id'],
    name: sanitizeName(raw['name']),
    avatar: sanitizeAvatar(raw['avatar']),
    createdAt: num(raw['createdAt'], now),
    lastPlayedAt: num(raw['lastPlayedAt'], now),
    settings: sanitizeSettings(raw['settings']),
    currentTier,
    unlockedTier,
    history,
    bests: sanitizeBests(raw['bests']),
    daily: sanitizeDaily(raw['daily']),
    peekCharges: int(raw['peekCharges'], 0, 0, SAVE.peekChargesMax),
    cosmetics,
    lastSeed:
      lastSeedValue === null || !isRec(last)
        ? null
        : { seed: lastSeedValue, tier: clampTier(num(last['tier'], 1)) },
    totalPlayMs: num(raw['totalPlayMs'], 0),
    heistsPlayed: Math.max(history.length, int(raw['heistsPlayed'], 0)),
    activeRun: sanitizeActiveRun(raw['activeRun']),
  };
}

/** Lenient root read (after migration). Drops invalid and duplicate profiles, caps at maxProfiles. */
export function sanitizeRoot(raw: unknown, now: number): SaveRoot {
  if (!isRec(raw)) return emptyRoot();
  const seen = new Set<string>();
  const profiles: ProfileSave[] = [];
  for (const p of Array.isArray(raw['profiles']) ? (raw['profiles'] as unknown[]) : []) {
    const profile = sanitizeProfile(p, now);
    if (profile === null || seen.has(profile.id) || profiles.length >= SAVE.maxProfiles) continue;
    seen.add(profile.id);
    profiles.push(profile);
  }
  const active = raw['activeProfileId'];
  return {
    version: SAVE_VERSION,
    activeProfileId:
      typeof active === 'string' && seen.has(active) ? active : (profiles[0]?.id ?? null),
    profiles,
    persistRequested: raw['persistRequested'] === true,
  };
}

// ---------------------------------------------------------------- progress

export interface ApplyOptions {
  readonly now: number;
  /** UTC day of the attempt (Daily Heist). */
  readonly dayKey: string;
  /** Active play time of this heist (glimpse + execute). */
  readonly playMs: number;
}

export interface ApplyOutcome {
  readonly profile: ProfileSave;
  /** Beat the previous unassisted best for the tier. */
  readonly newBest: boolean;
  readonly previous: HeistRecord | null;
  /** A Daily Heist that counted as today's one scored attempt. */
  readonly dailyScored: boolean;
  /** Adaptive difficulty: the Continue tier before and after this heist. */
  readonly tier: TierDecision;
  readonly peeksEarned: number;
}

/** Folds one finished heist into a profile. Pure. */
export function applyResult(
  profile: ProfileSave,
  record: HeistRecord,
  opts: ApplyOptions,
): ApplyOutcome {
  const key = String(record.tier);
  const best = profile.bests[key];
  const beats =
    !record.assisted &&
    record.outcome === 'escaped' &&
    (best === undefined || record.score > best.score);
  const bests = beats
    ? {
        ...profile.bests,
        [key]: {
          score: record.score,
          stars: record.stars,
          accuracy: record.accuracy,
          executeUsedMs: record.executeUsedMs,
          finishedAt: record.finishedAt,
          recordId: record.id,
        },
      }
    : profile.bests;
  const escaped = record.outcome === 'escaped';
  const history = normalizeHistory([...profile.history, record]);
  // Continue follows adaptive difficulty; any escape unlocks the next tier for free replay.
  const tier = nextTier(history, profile.currentTier);
  const unlockedTier = Math.max(
    profile.unlockedTier,
    tier.to,
    escaped ? Math.min(MAX_TIER, record.tier + 1) : 1,
  );

  let daily = profile.daily;
  let dailyScored = false;
  if (record.mode === 'daily' && !daily.entries.some((e) => e.day === opts.dayKey)) {
    const entries = normalizeDailyEntries([
      ...daily.entries,
      {
        day: opts.dayKey,
        seed: record.seed,
        score: record.score,
        stars: record.stars,
        outcome: record.outcome,
      },
    ]);
    const streak = streakOf(entries);
    daily = {
      entries,
      streak,
      bestStreak: Math.max(daily.bestStreak, streak),
      lastDay: opts.dayKey,
    };
    dailyScored = true;
  }
  const peeksEarned =
    (escaped && record.stars === 3 ? PEEK.perThreeStars : 0) +
    (dailyScored && escaped ? PEEK.perDailyEscape : 0);

  return {
    profile: {
      ...profile,
      lastPlayedAt: opts.now,
      currentTier: tier.to,
      unlockedTier,
      history,
      bests,
      daily,
      peekCharges: Math.min(SAVE.peekChargesMax, profile.peekCharges + peeksEarned),
      lastSeed: { seed: record.seed, tier: record.tier },
      totalPlayMs: profile.totalPlayMs + Math.max(0, opts.playMs),
      heistsPlayed: profile.heistsPlayed + 1,
      activeRun: null,
    },
    newBest: beats,
    previous: profile.history[profile.history.length - 1] ?? null,
    dailyScored,
    tier,
    peeksEarned,
  };
}

/**
 * Merge (import): keeps the best of each. Identity (id, name, avatar, settings) stays local.
 * Higher tiers, union of history (by record id), best score per tier, union of Daily entries
 * (first attempt per day), max streaks and counters. The in-progress heist stays local.
 */
export function mergeProfiles(local: ProfileSave, incoming: ProfileSave): ProfileSave {
  const bests: Record<string, BestEntry> = { ...local.bests };
  for (const [tier, b] of Object.entries(incoming.bests)) {
    const mine = bests[tier];
    if (mine === undefined || b.score > mine.score) bests[tier] = b;
  }
  // The same day played on both devices: each was that device's first attempt; keep the higher.
  const dailyByDay = new Map<string, DailyEntry>();
  for (const e of [...local.daily.entries, ...incoming.daily.entries]) {
    const mine = dailyByDay.get(e.day);
    if (mine === undefined || e.score > mine.score) dailyByDay.set(e.day, e);
  }
  const entries = normalizeDailyEntries([...dailyByDay.values()]);
  const streak = Math.max(streakOf(entries), local.daily.streak, incoming.daily.streak);
  const newer = incoming.lastPlayedAt > local.lastPlayedAt ? incoming : local;
  const history = normalizeHistory([...local.history, ...incoming.history]);
  return {
    ...local,
    createdAt: Math.min(local.createdAt, incoming.createdAt),
    lastPlayedAt: Math.max(local.lastPlayedAt, incoming.lastPlayedAt),
    currentTier: Math.max(local.currentTier, incoming.currentTier),
    unlockedTier: Math.max(local.unlockedTier, incoming.unlockedTier),
    history,
    bests,
    daily: {
      entries,
      streak,
      bestStreak: Math.max(streak, local.daily.bestStreak, incoming.daily.bestStreak),
      lastDay: entries[entries.length - 1]?.day ?? null,
    },
    peekCharges: Math.max(local.peekCharges, incoming.peekCharges),
    cosmetics: [...new Set([...local.cosmetics, ...incoming.cosmetics])].slice(
      0,
      SAVE.cosmeticsMax,
    ),
    lastSeed: newer.lastSeed ?? local.lastSeed ?? incoming.lastSeed,
    totalPlayMs: Math.max(local.totalPlayMs, incoming.totalPlayMs),
    heistsPlayed: Math.max(local.heistsPlayed, incoming.heistsPlayed, history.length),
  };
}

// ---------------------------------------------------------------- comparison

export interface TierComparison {
  readonly tier: number;
  /** Best score, or null when that profile has no best at this tier. */
  readonly mine: number | null;
  readonly theirs: number | null;
}

export interface ProfileComparison {
  readonly name: string;
  readonly otherName: string;
  readonly tiers: readonly TierComparison[];
  readonly mineHeists: number;
  readonly theirHeists: number;
  readonly mineDays: number;
  readonly theirDays: number;
  readonly sharedDays: number;
}

/** Compare two profiles without changing anything (M3). Pure. */
export function compareProfiles(a: ProfileSave, b: ProfileSave): ProfileComparison {
  const tiers = [...new Set([...Object.keys(a.bests), ...Object.keys(b.bests)])]
    .map(Number)
    .sort((x, y) => x - y)
    .map((tier) => ({
      tier,
      mine: a.bests[String(tier)]?.score ?? null,
      theirs: b.bests[String(tier)]?.score ?? null,
    }));
  const mineDays = new Set(a.daily.entries.map((e) => e.day));
  const theirDays = new Set(b.daily.entries.map((e) => e.day));
  const sharedDays = [...mineDays].filter((d) => theirDays.has(d)).length;
  return {
    name: a.name,
    otherName: b.name,
    tiers,
    mineHeists: a.heistsPlayed,
    theirHeists: b.heistsPlayed,
    mineDays: mineDays.size,
    theirDays: theirDays.size,
    sharedDays,
  };
}

export interface ProfileSummary {
  readonly name: string;
  readonly tier: number;
  readonly unlockedTier: number;
  readonly heistsPlayed: number;
  readonly lastPlayedAt: number;
  readonly bestStreak: number;
}

export function profileSummary(p: ProfileSave): ProfileSummary {
  return {
    name: p.name,
    tier: p.currentTier,
    unlockedTier: p.unlockedTier,
    heistsPlayed: p.heistsPlayed,
    lastPlayedAt: p.lastPlayedAt,
    bestStreak: p.daily.bestStreak,
  };
}
