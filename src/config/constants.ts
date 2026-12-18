/**
 * App-wide constants. Gameplay tunables (tiers, timings, scoring) get their own files from M3+
 * (`tiers.ts`), but every number the code depends on lives under src/config/.
 */

export const APP = {
  name: 'Memory Heist',
  shortName: 'Memory Heist',
  description:
    'Glimpse the room, the lights go out, steal the loot from memory. A calm stealth-puzzle that trains working memory and focus.',
} as const;

/** localStorage key for the versioned save. Backups use `${STORAGE_KEY}:backup:<time>`. */
export const STORAGE_KEY = 'memory-heist:v1';

/** Sound settings (audio/AudioEngine.ts). */
export const SOUND = {
  volumeSteps: [0, 0.25, 0.5, 0.75, 1],
  defaultVolume: 0.75,
} as const;

/** Profiles and saves. */
export const SAVE = {
  maxProfiles: 4,
  nameMaxLength: 20,
  defaultName: 'Thief',
  /** In-progress heist is saved this often during play (plus on hide / page close). */
  autosaveMs: 3000,
  /** Daily Heist entries kept per profile. */
  dailyHistoryLimit: 120,
  peekChargesMax: 99,
  cosmeticsMax: 64,
  /** Import text larger than this is rejected before decoding. */
  maxImportChars: 2_000_000,
} as const;

/** Scene keys: scenes refer to each other only through these strings, never by reference. */
export const SCENES = {
  boot: 'Boot',
  title: 'Title',
  profilePicker: 'ProfilePicker',
  briefing: 'Briefing',
  game: 'Game',
  pause: 'Pause',
  result: 'Result',
  stats: 'Stats',
  profile: 'Profile',
  settings: 'Settings',
  howToPlay: 'HowToPlay',
} as const;
export type SceneKey = (typeof SCENES)[keyof typeof SCENES];

/** How a heist was started from the title screen. */
export const HEIST_MODES = ['continue', 'new', 'daily'] as const;
export type HeistMode = (typeof HEIST_MODES)[number];

/** Generated texture keys (created once in the Boot scene). */
export const TEXTURES = {
  vignette: 'tex-vignette',
  beam: 'tex-beam',
  room: 'tex-room',
  edgeGlow: 'tex-edge-glow',
  mote: 'tex-mote',
} as const;

export const FONT_FAMILY =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Font sizes in CSS px. Nothing below 16 px (accessibility requirement). */
export const TYPE = {
  body: 16,
  button: 18,
  heading: 28,
  titleMin: 30,
  titleMax: 64,
} as const;

export const UI = {
  minTouchTarget: 56,
  buttonHeight: 56,
  buttonMaxWidth: 360,
  buttonRadius: 14,
  focusRingWidth: 3,
} as const;

/**
 * Rendering. The canvas renders at full device-pixel resolution (see ui/display.ts), capped
 * here: 3x covers every current phone; lower it if M9 profiling shows fill-rate limits.
 */
export const RENDER = {
  maxPixelRatio: 3,
  /**
   * Dynamic resolution: if gameplay averages below `downgradeFps` for `downgradeWindows`
   * consecutive 2 s windows, the pixel-ratio cap drops to `fallbackPixelRatio` (once).
   */
  fallbackPixelRatio: 2,
  downgradeFps: 50,
  downgradeWindows: 2,
} as const;

/** Frame-time monitor (ui/PerfMonitor.ts). `?perf` in the URL shows the overlay. */
export const PERF = {
  windowMs: 2000,
  /** Frames longer than this are tab switches or debugger pauses, not jank: window ignored. */
  hitchMs: 250,
  bufferFrames: 600,
} as const;

/** Ambient dust and sparkles (none under reduced motion). */
export const PARTICLES = {
  titleMax: 36,
  glimpseMax: 24,
  burst: 12,
  /** Hard cap on live particles per scene. */
  sceneMax: 64,
} as const;

/** Web Audio mix (audio/AudioEngine.ts). Gains are linear, 0..1. */
export const AUDIO = {
  headroom: 0.55,
  ambient: 0.05,
  laserHum: 0.035,
  maxVoices: 14,
  rampMs: 250,
} as const;

/** Game-screen layout: square board + HUD (below in portrait, beside in landscape). */
export const LAYOUT = {
  margin: 12,
  gap: 12,
  /** HUD must fit a 3x3 D-pad of 56 px targets plus padding. */
  hudMinPortrait: 184,
  hudMinLandscape: 196,
  hudFraction: 0.32,
  /** Safe area wider than height x this counts as landscape. */
  landscapeAspect: 1.15,
} as const;

/** Menu-screen layout (title and other button-list screens). */
export const MENU_LAYOUT = {
  margin: 16,
  buttonGap: 10,
  columnGap: 12,
  sectionGap: 16,
  titleMinHeight: 90,
  titleMaxHeight: 200,
  titleFraction: 0.22,
  sideTitleFraction: 0.45,
  landscapeAspect: 1.15,
} as const;

export const GRID = {
  minSize: 7,
  maxSize: 15,
} as const;

/** Game-screen HUD: D-pad, pause button and status text inside the HUD rect. */
export const HUD_LAYOUT = {
  padding: 8,
  gap: 8,
  /** D-pad cell size range (each arrow's hit area is one full cell). */
  dpadMinCell: 56,
  dpadMaxCell: 80,
  pauseMaxWidth: 160,
  statusMinHeight: 48,
} as const;

/**
 * Movement input. One tile per input; moves cannot repeat faster than minMoveIntervalMs, so
 * keyboard auto-repeat, D-pad hold, swipes and clicks all pace the same.
 */
export const INPUT = {
  minMoveIntervalMs: 150,
  stepTweenMs: 110,
  bumpTweenMs: 80,
  /** Wall-bump nudge, as a fraction of a tile. */
  bumpNudge: 0.16,
  swipe: {
    minDistance: 24,
    maxDurationMs: 600,
    axisRatio: 1.25,
  },
  holdRepeatDelayMs: 320,
  holdRepeatIntervalMs: 150,
  hapticBumpMs: 12,
  hapticLootMs: 18,
  /** Escape: a short double pulse. Caught: one longer pulse. */
  hapticEscapeMs: [18, 70, 18] as const,
  hapticCaughtMs: 90,
} as const;

export const MOTION = {
  sceneFadeMs: 350,
  searchlightSweepMs: 7000,
  searchlightArcDeg: 32,
  windowFlickerMs: 2600,
  toastMs: 4000,
  updateToastMs: 15000,
  /** After a heist ends the lights come back up, then the result screen opens. */
  fogLiftMs: 700,
  resultDelayMs: 1600,
  /** Title buttons ease in one after another. */
  staggerMs: 45,
  enterMs: 320,
} as const;

/** Simulation clock: frame deltas are clamped so a stalled frame never skips gameplay. */
export const CLOCK = {
  maxFrameMs: 100,
} as const;

/** Fog of memory (blackout/execute visuals). */
export const FOG = {
  /** Pooled wall-bump outlines (oldest is reused). */
  revealPool: 6,
  revealAlpha: 0.85,
  playerTileAlpha: 0.55,
  /** Timer shows the low-time state below this. */
  lowTimeMs: 10000,
  /** Awareness cue: footstep ripple around the player's tile. */
  rippleMs: 700,
  ripplePool: 2,
  /** Vignette pulse (cue and Heat). */
  pulseMs: 420,
  vignetteBase: 0.7,
  /** Edge-glow peak alpha for a full-strength pulse. */
  vignettePeak: 0.55,
  hapticHeatMs: 40,
  /** Result replay: target duration, and the per-tick floor/ceiling (ms). */
  replayTargetMs: 12000,
  replayMinTickMs: 60,
  replayHoldTicks: 6,
} as const;

/** Seed for the procedurally drawn title skyline (same city every launch). */
export const TITLE_SKYLINE_SEED = 0x6d656d;
