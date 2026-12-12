/**
 * Colour palette: noir-meets-cozy. Deep navy/charcoal darkness, warm amber light, cyan lasers.
 * Everything reads colours through a `Palette`, so the high-contrast and colour-blind-safe
 * variants (Settings, M8) are a drop-in swap.
 */
export interface Palette {
  readonly ink: number;
  readonly skyTop: number;
  readonly skyBottom: number;
  readonly buildingFar: number;
  readonly buildingNear: number;
  readonly window: number;
  readonly moon: number;
  readonly amber: number;
  readonly amberSoft: number;
  readonly cyan: number;
  readonly text: number;
  readonly textDim: number;
  readonly textOnAccent: number;
  readonly panel: number;
  readonly panelHover: number;
  readonly panelEdge: number;
  readonly focus: number;
  // Lit room (glimpse phase). Every tile kind also has a distinct shape, never colour alone.
  readonly floor: number;
  readonly floorAlt: number;
  readonly floorLine: number;
  readonly wall: number;
  readonly wallEdge: number;
  readonly door: number;
  readonly doorDetail: number;
  readonly laser: number;
  readonly loot: number;
  readonly lootDetail: number;
  readonly exit: number;
  readonly start: number;
  readonly plate: number;
  readonly vent: number;
  readonly player: number;
  readonly playerEdge: number;
  readonly boardFrame: number;
  readonly fog: number;
  readonly wallReveal: number;
  readonly playerTile: number;
  readonly timerGlimpse: number;
  readonly timerExecute: number;
  readonly timerLow: number;
  readonly timerTrack: number;
  readonly guard: number;
  readonly guardEdge: number;
  readonly guardCone: number;
  readonly guardRoute: number;
  readonly heat: number;
  readonly cue: number;
  readonly trail: number;
  readonly labelBg: string;
  /** Safest-route overlay (dashed) and its timing ghost. */
  readonly optimal: number;
  readonly star: number;
  readonly starEmpty: number;
}

export const DEFAULT_PALETTE: Palette = {
  ink: 0x070a14,
  skyTop: 0x0b1020,
  skyBottom: 0x1b2244,
  buildingFar: 0x141b38,
  buildingNear: 0x0a0e1c,
  window: 0xf2b45a,
  moon: 0xffe3b0,
  amber: 0xf2b45a,
  amberSoft: 0xffd9a0,
  cyan: 0x4fd6e8,
  text: 0xeee8dc,
  textDim: 0xa7afc4,
  textOnAccent: 0x1a1206,
  panel: 0x161d36,
  panelHover: 0x222b4e,
  panelEdge: 0x3a4570,
  focus: 0x4fd6e8,
  floor: 0x3b2b1d,
  floorAlt: 0x423120,
  floorLine: 0x5a4430,
  wall: 0x131a2e,
  wallEdge: 0x2b3556,
  door: 0x8a5a33,
  doorDetail: 0xe0b483,
  laser: 0x4fd6e8,
  loot: 0xffc857,
  lootDetail: 0x5a3a08,
  exit: 0x8fe3b0,
  start: 0xd9c9a8,
  plate: 0xc7ab7c,
  vent: 0x9aa4c0,
  player: 0xfff1d6,
  playerEdge: 0x1a1206,
  boardFrame: 0xffd9a0,
  fog: 0x05070f,
  wallReveal: 0x9fb2e8,
  playerTile: 0xffd9a0,
  timerGlimpse: 0xf2b45a,
  timerExecute: 0x4fd6e8,
  timerLow: 0xff9a6b,
  timerTrack: 0x2b3556,
  guard: 0xe58a74,
  guardEdge: 0x2a0f0a,
  guardCone: 0xffb59c,
  guardRoute: 0xffc2ad,
  heat: 0xff8a5c,
  cue: 0xbfd4ff,
  trail: 0xffd9a0,
  labelBg: 'rgba(12, 10, 20, 0.82)',
  optimal: 0x9ad8ff,
  star: 0xffc857,
  starEmpty: 0x6b7598,
};

/** 0xRRGGBB -> '#rrggbb' */
export function cssColor(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** 0xRRGGBB + alpha -> 'rgba(r, g, b, a)' for Canvas 2D drawing. */
export function cssRgba(hex: number, alpha: number): string {
  return `rgba(${(hex >> 16) & 0xff}, ${(hex >> 8) & 0xff}, ${hex & 0xff}, ${alpha})`;
}

/** 0xRRGGBB -> [r, g, b] (0-255) */
export function rgbChannels(hex: number): readonly [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

/** Avatar colours (a profile stores the index). Shapes differ too, so never colour alone. */
export const AVATAR_COLORS: readonly number[] = [
  0xf2b45a, 0x4fd6e8, 0x8fe3b0, 0xe58a74, 0xb9a4ff, 0xeee8dc,
];

// ---------------------------------------------------------------- accessible variants

/**
 * Colour-blind-safe overrides, based on the Okabe-Ito palette: hues stay distinguishable with
 * protanopia, deuteranopia and tritanopia. Every tile and marker also differs by shape.
 */
export const COLOR_BLIND_OVERRIDES: Partial<Palette> = {
  amber: 0xe69f00,
  amberSoft: 0xf5c15a,
  window: 0xe69f00,
  cyan: 0x56b4e9,
  focus: 0x56b4e9,
  laser: 0x56b4e9,
  loot: 0xf0e442,
  lootDetail: 0x4a3f00,
  exit: 0x2fbf8f,
  door: 0x9a6a2e,
  doorDetail: 0xe6c38a,
  guard: 0xd55e00,
  guardCone: 0xf08a4b,
  guardRoute: 0xf2a070,
  heat: 0xcc79a7,
  timerGlimpse: 0xe69f00,
  timerExecute: 0x56b4e9,
  timerLow: 0xcc79a7,
  optimal: 0x56b4e9,
  trail: 0xf0e442,
  star: 0xf0e442,
  cue: 0xa8d8f5,
};

/** High contrast: black and white UI, light floors against black walls (>= 3:1). */
export const HIGH_CONTRAST_OVERRIDES: Partial<Palette> = {
  ink: 0x000000,
  skyTop: 0x000000,
  skyBottom: 0x000000,
  text: 0xffffff,
  textDim: 0xdedede,
  textOnAccent: 0x000000,
  panel: 0x000000,
  panelHover: 0x262626,
  panelEdge: 0xffffff,
  floor: 0x606060,
  floorAlt: 0x5c5c5c,
  floorLine: 0x9a9a9a,
  wall: 0x000000,
  wallEdge: 0xffffff,
  fog: 0x000000,
  wallReveal: 0xffffff,
  playerTile: 0xffffff,
  player: 0xffffff,
  playerEdge: 0x000000,
  boardFrame: 0xffffff,
  timerTrack: 0x5a5a5a,
  starEmpty: 0xbdbdbd,
  labelBg: 'rgba(0, 0, 0, 0.92)',
};

export interface PaletteChoice {
  readonly highContrast: boolean;
  readonly colorBlind: boolean;
}

/** Colour-blind hues first, then high contrast on top (both can be on). */
export function paletteFor(choice: PaletteChoice): Palette {
  let p: Palette = DEFAULT_PALETTE;
  if (choice.colorBlind) p = { ...p, ...COLOR_BLIND_OVERRIDES };
  if (choice.highContrast) p = { ...p, ...HIGH_CONTRAST_OVERRIDES };
  return p;
}

/** WCAG relative luminance of 0xRRGGBB. */
export function luminance(hex: number): number {
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgbChannels(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio (1..21). */
export function contrastRatio(a: number, b: number): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
