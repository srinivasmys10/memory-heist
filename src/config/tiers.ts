/**
 * Difficulty tiers and heist rules. Every gameplay tunable lives here (or in constants.ts for
 * input feel). Fields marked (M8) are part of the table but only take effect in that milestone.
 */
import { INPUT } from './constants';

export interface TierConfig {
  readonly tier: number;
  readonly label: string;
  /** Odd, 7..15. */
  readonly gridSize: number;
  readonly glimpseMs: number;
  /** Think-but-don't-move pause after the blackout (0 = none). */
  readonly planningMs: number;
  readonly executeMs: number;
  /** Fixed simulation tick during execute (guards and cycles step on ticks). */
  readonly tickMs: number;
  readonly lootCount: number;
  /** Accepted length of the optimal safe path, in moves: not trivial, not impossible. */
  readonly pathRange: readonly [number, number];
  /** Chance to knock out an inner maze wall, creating loops (alternative routes). */
  readonly loopChance: number;
  /** Open 3x3 rooms carved into the maze. */
  readonly roomCount: number;
  readonly guardCount: number;
  /** Tiles per tick (whole numbers). */
  readonly guardSpeed: number;
  /** Vision cone length in tiles (2-3). */
  readonly guardVision: number;
  readonly doorCount: number;
  /** [open ticks, closed ticks], repeating. */
  readonly doorCycle: readonly [number, number];
  readonly laserCount: number;
  /** [on ticks, off ticks], repeating. */
  readonly laserCycle: readonly [number, number];
  /** Pressure plates: stepping on one opens its linked door for good. */
  readonly plateCount: number;
  /** Vent pairs: stepping into one vent comes out of the other. */
  readonly ventPairs: number;
  readonly peekCharges: number; // (M8)
  /** Awareness cues (footstep ripple, vignette pulse) when the setting is "Auto". */
  readonly cuesDefault: boolean;
  /** Show teaching hints for the three phases. */
  readonly tutorial: boolean;
}

type TierRow = Omit<TierConfig, 'tier' | 'label' | 'tutorial'>;

const BASE = {
  guardCount: 0,
  guardSpeed: 1,
  guardVision: 2,
  doorCount: 0,
  doorCycle: [5, 3],
  laserCount: 0,
  laserCycle: [3, 3],
  plateCount: 0,
  ventPairs: 0,
} as const;

// prettier-ignore
const ROWS: readonly TierRow[] = [
  // 1-2 tutorial: no guards, static walls, long glimpse.
  { ...BASE, gridSize: 7,  glimpseMs: 12000, planningMs: 1500, executeMs: 45000, tickMs: 400, lootCount: 1, pathRange: [8, 14],  loopChance: 0.1,  roomCount: 0, peekCharges: 0, cuesDefault: true },
  { ...BASE, gridSize: 7,  glimpseMs: 11000, planningMs: 1500, executeMs: 45000, tickMs: 400, lootCount: 1, pathRange: [9, 16],  loopChance: 0.15, roomCount: 1, peekCharges: 0, cuesDefault: true },
  // 3-5: one guard, doors.
  { ...BASE, gridSize: 9,  glimpseMs: 10000, planningMs: 1500, executeMs: 50000, tickMs: 380, lootCount: 1, pathRange: [12, 22], loopChance: 0.15, roomCount: 1, guardCount: 1, doorCount: 1, peekCharges: 1, cuesDefault: true },
  { ...BASE, gridSize: 9,  glimpseMs: 9000,  planningMs: 1200, executeMs: 50000, tickMs: 360, lootCount: 1, pathRange: [14, 24], loopChance: 0.18, roomCount: 1, guardCount: 1, doorCount: 2, peekCharges: 1, cuesDefault: true },
  { ...BASE, gridSize: 11, glimpseMs: 8000,  planningMs: 1200, executeMs: 60000, tickMs: 340, lootCount: 1, pathRange: [16, 30], loopChance: 0.18, roomCount: 2, guardCount: 1, doorCount: 2, doorCycle: [4, 3], peekCharges: 1, cuesDefault: true },
  // 6-9: two guards, lasers, shorter glimpse.
  { ...BASE, gridSize: 11, glimpseMs: 7000,  planningMs: 1000, executeMs: 60000, tickMs: 320, lootCount: 2, pathRange: [18, 34], loopChance: 0.2,  roomCount: 2, guardCount: 2, doorCount: 2, doorCycle: [4, 3], laserCount: 2, peekCharges: 1, cuesDefault: false },
  { ...BASE, gridSize: 11, glimpseMs: 6000,  planningMs: 1000, executeMs: 65000, tickMs: 300, lootCount: 2, pathRange: [20, 36], loopChance: 0.2,  roomCount: 2, guardCount: 2, doorCount: 2, doorCycle: [4, 3], laserCount: 3, peekCharges: 1, cuesDefault: false },
  { ...BASE, gridSize: 13, glimpseMs: 5500,  planningMs: 1000, executeMs: 70000, tickMs: 300, lootCount: 2, pathRange: [22, 42], loopChance: 0.2,  roomCount: 2, guardCount: 2, guardVision: 3, doorCount: 3, doorCycle: [4, 3], laserCount: 3, laserCycle: [3, 2], peekCharges: 2, cuesDefault: false },
  { ...BASE, gridSize: 13, glimpseMs: 5000,  planningMs: 800,  executeMs: 70000, tickMs: 280, lootCount: 2, pathRange: [24, 44], loopChance: 0.22, roomCount: 3, guardCount: 2, guardVision: 3, doorCount: 3, doorCycle: [3, 3], laserCount: 4, laserCycle: [3, 2], peekCharges: 2, cuesDefault: false },
  // 10+: three to four guards, plates, vents, minimal glimpse.
  { ...BASE, gridSize: 13, glimpseMs: 4500,  planningMs: 800,  executeMs: 75000, tickMs: 270, lootCount: 2, pathRange: [26, 46], loopChance: 0.22, roomCount: 3, guardCount: 3, guardVision: 3, doorCount: 3, doorCycle: [3, 3], laserCount: 4, laserCycle: [3, 2], plateCount: 1, ventPairs: 1, peekCharges: 2, cuesDefault: false },
  { ...BASE, gridSize: 15, glimpseMs: 4000,  planningMs: 600,  executeMs: 80000, tickMs: 260, lootCount: 2, pathRange: [28, 52], loopChance: 0.22, roomCount: 3, guardCount: 3, guardVision: 3, doorCount: 4, doorCycle: [3, 3], laserCount: 5, laserCycle: [3, 2], plateCount: 1, ventPairs: 1, peekCharges: 2, cuesDefault: false },
  { ...BASE, gridSize: 15, glimpseMs: 3000,  planningMs: 500,  executeMs: 85000, tickMs: 250, lootCount: 3, pathRange: [32, 60], loopChance: 0.25, roomCount: 3, guardCount: 4, guardVision: 3, doorCount: 4, doorCycle: [3, 3], laserCount: 6, laserCycle: [3, 2], plateCount: 1, ventPairs: 1, peekCharges: 3, cuesDefault: false },
];

export const TIERS: readonly TierConfig[] = ROWS.map((row, i) => ({
  ...row,
  tier: i + 1,
  label: `Tier ${i + 1}`,
  tutorial: i < 2,
}));

export const MIN_TIER = 1;
export const MAX_TIER = TIERS.length;

export function clampTier(tier: number): number {
  if (!Number.isFinite(tier)) return MIN_TIER;
  return Math.min(MAX_TIER, Math.max(MIN_TIER, Math.round(tier)));
}

export function tierConfig(tier: number): TierConfig {
  const config = TIERS[clampTier(tier) - 1];
  if (config === undefined) throw new Error(`No config for tier ${tier}`);
  return config;
}

/** Rules shared by all tiers. */
/** G5: per-run difficulty overrides (practice / accessibility; results are flagged). */
export const HEIST_OVERRIDES = {
  /** Execute-time multiplier when "Fast timer" is on. */
  fastTimerScale: 0.75,
  /** Clamp for custom timer scales. */
  minTimerScale: 0.25,
} as const;

export const HEIST_RULES = {
  /** Lights-out fade between glimpse and planning/execute. */
  blackoutMs: 800,
  /** Time taken off the execute clock for each wall or closed-door bump (soft penalty). */
  bumpPenaltyMs: 1000,
  /** How long a bumped wall (or a tripped laser) stays faintly outlined. */
  wallRevealMs: 1500,
  /** Moves closer together than this are ignored by the simulation (matches the input gate). */
  minMoveIntervalMs: INPUT.minMoveIntervalMs,
  /** Heat at which the heist ends as a soft fail ("Caught"). */
  maxHeat: 3,
  /** After gaining Heat, no more Heat for this many ticks (time to step out of a cone). */
  heatGraceTicks: 3,
  /** Footstep cue when a guard is within this many tiles (Manhattan). */
  cueRange: 2,
  /** Generator search limits (reject and regenerate until a layout fits the tier). */
  maxLayouts: 60,
  maxPlacementsPerLayout: 40,
  hazardTries: 25,
  /** Hazards may make the safe route longer than pathRange by up to this many moves. */
  pathSlack: 12,
  /** Guard patrol path length in tiles (one way). */
  guardPathRange: [4, 9],
  /** Guards start at least this far (in moves) from the player. */
  guardStartDistance: 5,
  /** Solver bitmask limits. */
  maxLoot: 4,
  maxPlates: 1,
  maxVentPairs: 1,
  /** Door/laser timing glyphs show at most this many ticks. */
  maxGlyphTicks: 10,
  /** Peek: re-shows the room for this long, available this long after execute starts. */
  peekMs: 800,
  peekDelayMs: 5000,
} as const;

/** Peek charges: a profile's bank. Each tier also caps how many one heist may use (peekCharges). */
export const PEEK = {
  startingCharges: 3,
  /** Earned for every 3-star escape. */
  perThreeStars: 1,
  /** Earned for escaping the day's scored Daily Heist. */
  perDailyEscape: 1,
} as const;

/**
 * Adaptive difficulty (logic/adaptive.ts). Only the last `window` non-Daily heists count, and
 * only those played at the player's current tier: replays of other tiers never move it.
 */
export const ADAPTIVE = {
  window: 3,
  /** Up one tier: `window` escapes in a row with at most this much Heat in total... */
  raiseMaxHeat: 1,
  /** ...and on average no more than this share of the time limit used. */
  raiseMaxTimeRatio: 0.8,
  /** Down one tier: this many failures (timeout or caught) within the window. */
  lowerFailures: 2,
} as const;

/** Assists (Settings). Assisted runs are flagged and never count as personal bests. */
export const ASSISTS = {
  glimpseMultipliers: [1, 1.5, 2],
} as const;

/**
 * Score = completion + loot + speed + early-ready - bump and Heat penalties (floored at 0).
 * Speed and early-ready bonuses only apply to escapes with zero Heat: accuracy beats speed.
 */
export const SCORING = {
  completion: 1000,
  perLoot: 250,
  /** Times the share of the execute limit left unused. */
  speedMax: 300,
  /** Times the share of the (unassisted) glimpse left unused. */
  readyMax: 200,
  bumpPenalty: 75,
  heatPenalty: 250,
  /** Each bump also shrinks the speed and early-ready bonuses by this share (4 bumps: none). */
  speedLossPerBump: 0.25,
  /**
   * Stars: 1 for any escape; 2 at this share of the heist's maximum score; 3 at the second
   * share AND zero Heat. A timeout or catch earns 0 stars.
   */
  starRatios: [0.68, 0.8],
} as const;

export const METRICS = {
  /** Gaps between moves longer than this count as idle time (the excess only). */
  idleThresholdMs: 2000,
  /** Accuracy trend bucket ("per minute"). */
  trendBucketMs: 60000,
  /** Results kept per profile. */
  historyLimit: 100,
  /** Stats screen: days in the daily chart, heists in the per-heist chart. */
  trendDays: 14,
  trendHeists: 20,
} as const;

/** Daily Heist: same seed for everyone (from the UTC date), fixed tier. */
export const DAILY = {
  tier: 5,
} as const;
