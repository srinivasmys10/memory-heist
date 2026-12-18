/**
 * Responsive layout maths. Pure functions (no Phaser) so they are unit-tested at every target
 * viewport; scenes call them on create and on every resize.
 */
import { HUD_LAYOUT, LAYOUT, MENU_LAYOUT, RENDER, UI } from '../config/constants';

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type Orientation = 'portrait' | 'landscape';
/** Which side the HUD sits on in landscape ('start' = left, for left-handed layout). */
export type HudSide = 'start' | 'end';

export const ZERO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The viewport minus safe-area insets minus a uniform margin. */
export function insetRect(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  margin: number,
): Rect {
  return {
    x: insets.left + margin,
    y: insets.top + margin,
    width: Math.max(0, viewWidth - insets.left - insets.right - margin * 2),
    height: Math.max(0, viewHeight - insets.top - insets.bottom - margin * 2),
  };
}

export function orientationOf(rect: Rect, landscapeAspect: number): Orientation {
  return rect.width > rect.height * landscapeAspect ? 'landscape' : 'portrait';
}

// ---------------------------------------------------------------- game screen

export interface GameLayoutConfig {
  readonly margin: number;
  readonly gap: number;
  readonly hudMinPortrait: number;
  readonly hudMinLandscape: number;
  readonly hudFraction: number;
  readonly landscapeAspect: number;
}

export interface GameLayout {
  readonly orientation: Orientation;
  readonly safe: Rect;
  /** Square board; width === height === tileSize * gridSize. */
  readonly board: Rect;
  readonly hud: Rect;
  readonly tileSize: number;
}

/**
 * Fits the largest square board for `gridSize` tiles, with the HUD below (portrait) or beside
 * (landscape) it. Tile size is an integer so tiles stay pixel-aligned.
 */
export function computeGameLayout(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  gridSize: number,
  hudSide: HudSide = 'end',
  config: GameLayoutConfig = LAYOUT,
): GameLayout {
  const safe = insetRect(viewWidth, viewHeight, insets, config.margin);
  const orientation = orientationOf(safe, config.landscapeAspect);
  const cells = Math.max(1, Math.floor(gridSize));

  if (orientation === 'portrait') {
    const hudHeight = clamp(
      Math.round(safe.height * config.hudFraction),
      config.hudMinPortrait,
      safe.height,
    );
    const boardArea = Math.max(0, safe.height - hudHeight - config.gap);
    const tileSize = Math.max(1, Math.floor(Math.min(safe.width, boardArea) / cells));
    const side = tileSize * cells;
    return {
      orientation,
      safe,
      tileSize,
      board: {
        x: safe.x + Math.floor((safe.width - side) / 2),
        y: safe.y + Math.floor((boardArea - side) / 2),
        width: side,
        height: side,
      },
      hud: { x: safe.x, y: safe.y + safe.height - hudHeight, width: safe.width, height: hudHeight },
    };
  }

  const hudWidth = clamp(
    Math.round(safe.width * config.hudFraction),
    config.hudMinLandscape,
    safe.width,
  );
  const boardArea = Math.max(0, safe.width - hudWidth - config.gap);
  const tileSize = Math.max(1, Math.floor(Math.min(safe.height, boardArea) / cells));
  const side = tileSize * cells;
  const boardAreaX = hudSide === 'end' ? safe.x : safe.x + hudWidth + config.gap;
  return {
    orientation,
    safe,
    tileSize,
    board: {
      x: boardAreaX + Math.floor((boardArea - side) / 2),
      y: safe.y + Math.floor((safe.height - side) / 2),
      width: side,
      height: side,
    },
    hud: {
      x: hudSide === 'end' ? safe.x + safe.width - hudWidth : safe.x,
      y: safe.y,
      width: hudWidth,
      height: safe.height,
    },
  };
}

// ---------------------------------------------------------------- menu screens

export interface MenuLayoutConfig {
  readonly margin: number;
  readonly buttonGap: number;
  readonly columnGap: number;
  readonly sectionGap: number;
  readonly titleMinHeight: number;
  readonly titleMaxHeight: number;
  readonly titleFraction: number;
  readonly sideTitleFraction: number;
  readonly landscapeAspect: number;
  readonly buttonHeight: number;
  readonly buttonMaxWidth: number;
}

export const MENU_LAYOUT_DEFAULTS: MenuLayoutConfig = {
  ...MENU_LAYOUT,
  buttonHeight: UI.buttonHeight,
  buttonMaxWidth: UI.buttonMaxWidth,
};

export interface MenuLayout {
  /** 'stacked': title above buttons. 'split': title left, buttons right (short landscape). */
  readonly mode: 'stacked' | 'split';
  /** 2 columns: the first (primary) button spans both columns, the rest pair up. */
  readonly columns: 1 | 2;
  readonly safe: Rect;
  readonly title: Rect;
  readonly buttons: readonly Rect[];
}

function listHeight(count: number, columns: 1 | 2, config: MenuLayoutConfig): number {
  if (count <= 0) return 0;
  const rows = columns === 1 ? count : 1 + Math.ceil((count - 1) / 2);
  return rows * config.buttonHeight + (rows - 1) * config.buttonGap;
}

function placeButtons(
  count: number,
  columns: 1 | 2,
  left: number,
  top: number,
  columnWidth: number,
  config: MenuLayoutConfig,
): Rect[] {
  const rowStep = config.buttonHeight + config.buttonGap;
  const fullWidth = columns === 1 ? columnWidth : columnWidth * 2 + config.columnGap;
  const rects: Rect[] = [];
  for (let i = 0; i < count; i++) {
    if (columns === 1 || i === 0) {
      const row = columns === 1 ? i : 0;
      rects.push({
        x: left,
        y: top + row * rowStep,
        width: fullWidth,
        height: config.buttonHeight,
      });
    } else {
      const index = i - 1;
      const row = 1 + Math.floor(index / 2);
      const column = index % 2;
      rects.push({
        x: left + column * (columnWidth + config.columnGap),
        y: top + row * rowStep,
        width: columnWidth,
        height: config.buttonHeight,
      });
    }
  }
  return rects;
}

/**
 * Lays out a title block and `count` buttons. Tries, in order: one stacked column; in
 * landscape a split layout (1 then 2 columns); a stacked 2-column grid. Buttons never shrink
 * below `buttonHeight` (the 56 px touch-target minimum).
 */
export function computeMenuLayout(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  count: number,
  config: MenuLayoutConfig = MENU_LAYOUT_DEFAULTS,
): MenuLayout {
  const safe = insetRect(viewWidth, viewHeight, insets, config.margin);
  const landscape = orientationOf(safe, config.landscapeAspect) === 'landscape';
  const titleHeight = clamp(
    Math.round(safe.height * config.titleFraction),
    config.titleMinHeight,
    config.titleMaxHeight,
  );
  const splitTitleWidth = Math.round(safe.width * config.sideTitleFraction);
  const splitAreaWidth = safe.width - splitTitleWidth - config.sectionGap;

  const columnWidthFor = (columns: 1 | 2, areaWidth: number): number =>
    columns === 1
      ? Math.min(config.buttonMaxWidth, areaWidth)
      : Math.min(config.buttonMaxWidth, Math.floor((areaWidth - config.columnGap) / 2));

  const stacked = (columns: 1 | 2): MenuLayout => {
    const total = titleHeight + config.sectionGap + listHeight(count, columns, config);
    const columnWidth = columnWidthFor(columns, safe.width);
    const blockWidth = columns === 1 ? columnWidth : columnWidth * 2 + config.columnGap;
    const top = safe.y + Math.max(0, Math.floor((safe.height - total) / 2));
    const left = safe.x + Math.floor((safe.width - blockWidth) / 2);
    return {
      mode: 'stacked',
      columns,
      safe,
      title: { x: safe.x, y: top, width: safe.width, height: titleHeight },
      buttons: placeButtons(
        count,
        columns,
        left,
        top + titleHeight + config.sectionGap,
        columnWidth,
        config,
      ),
    };
  };

  const split = (columns: 1 | 2): MenuLayout => {
    const height = listHeight(count, columns, config);
    const columnWidth = columnWidthFor(columns, splitAreaWidth);
    const blockWidth = columns === 1 ? columnWidth : columnWidth * 2 + config.columnGap;
    const left =
      safe.x + splitTitleWidth + config.sectionGap + Math.floor((splitAreaWidth - blockWidth) / 2);
    const top = safe.y + Math.max(0, Math.floor((safe.height - height) / 2));
    return {
      mode: 'split',
      columns,
      safe,
      title: { x: safe.x, y: safe.y, width: splitTitleWidth, height: safe.height },
      buttons: placeButtons(count, columns, left, top, columnWidth, config),
    };
  };

  const stackedFits = (columns: 1 | 2): boolean =>
    titleHeight + config.sectionGap + listHeight(count, columns, config) <= safe.height;
  const splitFits = (columns: 1 | 2): boolean =>
    splitAreaWidth > 0 && listHeight(count, columns, config) <= safe.height;

  if (stackedFits(1)) return stacked(1);
  if (landscape) {
    if (splitFits(1)) return split(1);
    if (splitFits(2)) return split(2);
  }
  if (stackedFits(2)) return stacked(2);
  // Extremely small viewport: keep minimum touch-target sizes even if it overflows.
  return landscape ? split(2) : stacked(2);
}

// ---------------------------------------------------------------- game HUD

export interface HudLayoutConfig {
  readonly padding: number;
  readonly gap: number;
  readonly dpadMinCell: number;
  readonly dpadMaxCell: number;
  readonly pauseMaxWidth: number;
  readonly statusMinHeight: number;
  readonly buttonHeight: number;
}

export const HUD_LAYOUT_DEFAULTS: HudLayoutConfig = {
  ...HUD_LAYOUT,
  buttonHeight: UI.buttonHeight,
};

export interface HudLayout {
  /** Square 3x3 D-pad area, or null when the D-pad is hidden (swipe controls). */
  readonly dpad: Rect | null;
  readonly dpadCell: number;
  readonly pause: Rect;
  /** Phase action button ("I'm ready", "Go"; Peek in M8). */
  readonly action: Rect;
  /** Timer ring + status text. */
  readonly status: Rect;
}

/**
 * Places the D-pad, pause button, action button and status inside the HUD rect.
 * Portrait + D-pad: D-pad in the bottom corner on the handed side; beside it a column with
 *   pause (top), status (middle) and the action button (bottom, near the thumb).
 * Portrait, swipe: one row with action and pause (pause on the handed side), status below.
 * Landscape (HUD is a side column): pause + action row on top, status, then the D-pad.
 */
export function computeHudLayout(
  hud: Rect,
  orientation: Orientation,
  handedness: 'right' | 'left',
  showDpad: boolean,
  config: HudLayoutConfig = HUD_LAYOUT_DEFAULTS,
): HudLayout {
  const pad = config.padding;
  const gap = config.gap;
  const inner: Rect = {
    x: hud.x + pad,
    y: hud.y + pad,
    width: Math.max(0, hud.width - pad * 2),
    height: Math.max(0, hud.height - pad * 2),
  };
  const right = handedness === 'right';
  const bh = config.buttonHeight;

  /** Two buttons side by side; `outer` (pause) goes on the handed edge. */
  const buttonRow = (row: Rect, outerWidth: number): { outer: Rect; inner: Rect } => {
    const ow = Math.min(outerWidth, Math.floor((row.width - gap) / 2));
    const iw = row.width - ow - gap;
    const outer: Rect = {
      x: right ? row.x + row.width - ow : row.x,
      y: row.y,
      width: ow,
      height: bh,
    };
    const innerBtn: Rect = { x: right ? row.x : row.x + ow + gap, y: row.y, width: iw, height: bh };
    return { outer, inner: innerBtn };
  };

  if (orientation === 'portrait') {
    if (!showDpad) {
      const row = buttonRow({ ...inner, height: bh }, config.pauseMaxWidth);
      const statusY = inner.y + bh + gap;
      return {
        dpad: null,
        dpadCell: 0,
        pause: row.outer,
        action: row.inner,
        status: {
          x: inner.x,
          y: statusY,
          width: inner.width,
          height: inner.y + inner.height - statusY,
        },
      };
    }
    const cell = clamp(
      Math.floor(Math.min(inner.height, inner.width * 0.55) / 3),
      config.dpadMinCell,
      config.dpadMaxCell,
    );
    const size = cell * 3;
    const dpad: Rect = {
      x: right ? inner.x + inner.width - size : inner.x,
      y: inner.y + inner.height - size,
      width: size,
      height: size,
    };
    const sideX = right ? inner.x : inner.x + size + gap;
    const sideWidth = Math.max(0, inner.width - size - gap);
    const pauseWidth = Math.min(config.pauseMaxWidth, sideWidth);
    const pause: Rect = {
      x: right ? sideX : sideX + sideWidth - pauseWidth,
      y: inner.y,
      width: pauseWidth,
      height: bh,
    };
    const action: Rect = { x: sideX, y: inner.y + inner.height - bh, width: sideWidth, height: bh };
    const statusY = inner.y + bh + gap;
    return {
      dpad,
      dpadCell: cell,
      pause,
      action,
      status: {
        x: sideX,
        y: statusY,
        width: sideWidth,
        height: Math.max(0, action.y - gap - statusY),
      },
    };
  }

  // Landscape column.
  const row = buttonRow({ ...inner, height: bh }, config.pauseMaxWidth);
  const statusY = inner.y + bh + gap;
  if (!showDpad) {
    return {
      dpad: null,
      dpadCell: 0,
      pause: row.outer,
      action: row.inner,
      status: {
        x: inner.x,
        y: statusY,
        width: inner.width,
        height: inner.y + inner.height - statusY,
      },
    };
  }
  const verticalRoom = inner.height - bh - config.statusMinHeight - gap * 2;
  const cell = clamp(
    Math.floor(Math.min(inner.width, verticalRoom) / 3),
    config.dpadMinCell,
    config.dpadMaxCell,
  );
  const size = cell * 3;
  const dpad: Rect = {
    x: inner.x + Math.floor((inner.width - size) / 2),
    y: inner.y + inner.height - size,
    width: size,
    height: size,
  };
  return {
    dpad,
    dpadCell: cell,
    pause: row.outer,
    action: row.inner,
    status: {
      x: inner.x,
      y: statusY,
      width: inner.width,
      height: Math.max(0, dpad.y - gap - statusY),
    },
  };
}

// ---------------------------------------------------------------- result screen

export interface ResultLayout {
  readonly orientation: Orientation;
  readonly safe: Rect;
  /** Heading, stars and the summary lines. */
  readonly text: Rect;
  /** Area for the reveal board or the details panel; null when there is no run to show. */
  readonly panel: Rect | null;
  /** Largest square inside `panel` (the reveal board). */
  readonly board: Rect | null;
  readonly buttons: readonly Rect[];
}

const RESULT = { gap: 12, minButtonWidth: 104, landscapeBoardFraction: 0.56 } as const;

/**
 * Buttons in as few rows as possible (each at least `minWidth` wide), balanced across rows:
 * 4 buttons that fit 3 per row become 2 + 2, 5 become 3 + 2.
 */
function buttonBlock(
  area: Rect,
  count: number,
  gap: number,
  maxWidth: number,
  height: number,
  minWidth: number = RESULT.minButtonWidth,
): { rects: Rect[]; height: number } {
  const fit = (columns: number): number => Math.floor((area.width - gap * (columns - 1)) / columns);
  let maxColumns = Math.max(1, count);
  while (maxColumns > 1 && fit(maxColumns) < minWidth) maxColumns--;
  const rows = Math.ceil(count / maxColumns);
  const columns = Math.ceil(count / rows);
  const w = Math.min(maxWidth, fit(columns));
  const rects: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / columns);
    const inRow = Math.min(columns, count - row * columns);
    const rowWidth = w * inRow + gap * (inRow - 1);
    const x0 = area.x + Math.floor((area.width - rowWidth) / 2);
    rects.push({
      x: x0 + (i % columns) * (w + gap),
      y: area.y + row * (height + gap),
      width: w,
      height,
    });
  }
  return { rects, height: rows * height + (rows - 1) * gap };
}

function squareIn(r: Rect): Rect {
  const side = Math.max(0, Math.min(r.width, r.height));
  return {
    x: r.x + Math.floor((r.width - side) / 2),
    y: r.y + Math.floor((r.height - side) / 2),
    width: side,
    height: side,
  };
}

/**
 * Result screen: text (heading, stars, summary), a panel (reveal board or details) and the
 * action buttons. Portrait: text on top, panel in the middle, buttons at the bottom (thumb
 * reach). Landscape: panel on the left, text and buttons in a column on the right.
 * `textHeight` is measured by the caller at `text.width` (call once with 0 to get the width).
 */
export function computeResultLayout(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  textHeight: number,
  buttonCount: number,
  hasBoard: boolean,
): ResultLayout {
  const gap = RESULT.gap;
  const bh = UI.buttonHeight;
  const safe = insetRect(viewWidth, viewHeight, insets, LAYOUT.margin);
  const landscape = hasBoard && orientationOf(safe, LAYOUT.landscapeAspect) === 'landscape';

  if (!landscape) {
    const text: Rect = { x: safe.x, y: safe.y, width: safe.width, height: textHeight };
    const probe = buttonBlock({ ...safe, height: 0 }, buttonCount, gap, UI.buttonMaxWidth, bh);
    const buttonsTop = safe.y + safe.height - probe.height;
    const block = buttonBlock(
      { x: safe.x, y: buttonsTop, width: safe.width, height: probe.height },
      buttonCount,
      gap,
      UI.buttonMaxWidth,
      bh,
    );
    let panel: Rect | null = null;
    if (hasBoard) {
      const top = safe.y + textHeight + gap;
      panel = { x: safe.x, y: top, width: safe.width, height: Math.max(0, buttonsTop - gap - top) };
    }
    return {
      orientation: 'portrait',
      safe,
      text,
      panel,
      board: panel === null ? null : squareIn(panel),
      buttons: block.rects,
    };
  }

  const side = Math.min(safe.height, Math.floor(safe.width * RESULT.landscapeBoardFraction));
  const panel: Rect = { x: safe.x, y: safe.y, width: side, height: safe.height };
  const column: Rect = {
    x: safe.x + side + gap,
    y: safe.y,
    width: safe.width - side - gap,
    height: safe.height,
  };
  const text: Rect = { x: column.x, y: column.y, width: column.width, height: textHeight };
  const probe = buttonBlock({ ...column, height: 0 }, buttonCount, gap, UI.buttonMaxWidth, bh);
  const top = column.y + column.height - probe.height;
  const block = buttonBlock(
    { x: column.x, y: top, width: column.width, height: probe.height },
    buttonCount,
    gap,
    UI.buttonMaxWidth,
    bh,
  );
  return {
    orientation: 'landscape',
    safe,
    text,
    panel,
    board: squareIn(panel),
    buttons: block.rects,
  };
}

// ---------------------------------------------------------------- menu-style screens (StubScene)

export interface StubLayout {
  readonly safe: Rect;
  readonly buttons: readonly Rect[];
}

const STUB = { margin: LAYOUT.margin + 4, minButtonWidth: 120 } as const;

export function stubSafeRect(viewWidth: number, viewHeight: number, insets: Insets): Rect {
  return insetRect(viewWidth, viewHeight, insets, STUB.margin);
}

/**
 * Buttons below a text block (`textHeight` from the top of the safe area): one column anchored
 * to the bottom when it fits (thumb reach), else a grid with as few rows as possible.
 */
export function computeStubLayout(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  textHeight: number,
  count: number,
): StubLayout {
  const safe = stubSafeRect(viewWidth, viewHeight, insets);
  const gap = MENU_LAYOUT.buttonGap;
  const bh = UI.buttonHeight;
  const room = safe.height - textHeight - MENU_LAYOUT.sectionGap;
  const stack = count * bh + (count - 1) * gap;
  if (stack <= room) {
    const w = Math.min(UI.buttonMaxWidth, safe.width);
    const top = safe.y + safe.height - stack;
    const x = safe.x + Math.floor((safe.width - w) / 2);
    return {
      safe,
      buttons: Array.from({ length: count }, (_, i) => ({
        x,
        y: top + i * (bh + gap),
        width: w,
        height: bh,
      })),
    };
  }
  const probe = buttonBlock(
    { ...safe, height: 0 },
    count,
    gap,
    UI.buttonMaxWidth,
    bh,
    STUB.minButtonWidth,
  );
  const top = safe.y + safe.height - probe.height;
  const block = buttonBlock(
    { x: safe.x, y: top, width: safe.width, height: probe.height },
    count,
    gap,
    UI.buttonMaxWidth,
    bh,
    STUB.minButtonWidth,
  );
  return { safe, buttons: block.rects };
}

// ---------------------------------------------------------------- stats screen

export interface StatsLayout {
  readonly safe: Rect;
  readonly text: Rect;
  /** Area between the text and the buttons (charts, or the personal bests list). */
  readonly panel: Rect;
  readonly charts: readonly [Rect, Rect];
  readonly buttons: readonly Rect[];
}

/** Two charts stacked (portrait) or side by side (wide), between the summary and the buttons. */
export function computeStatsLayout(
  viewWidth: number,
  viewHeight: number,
  insets: Insets,
  textHeight: number,
  buttonCount: number,
): StatsLayout {
  const gap = RESULT.gap;
  const safe = insetRect(viewWidth, viewHeight, insets, LAYOUT.margin);
  const text: Rect = { x: safe.x, y: safe.y, width: safe.width, height: textHeight };
  const probe = buttonBlock(
    { ...safe, height: 0 },
    buttonCount,
    gap,
    UI.buttonMaxWidth,
    UI.buttonHeight,
  );
  const top = safe.y + safe.height - probe.height;
  const block = buttonBlock(
    { x: safe.x, y: top, width: safe.width, height: probe.height },
    buttonCount,
    gap,
    UI.buttonMaxWidth,
    UI.buttonHeight,
  );
  const panelTop = safe.y + textHeight + gap;
  const panel: Rect = {
    x: safe.x,
    y: panelTop,
    width: safe.width,
    height: Math.max(0, top - gap - panelTop),
  };
  const sideBySide = panel.width >= panel.height * 1.6;
  const charts: [Rect, Rect] = sideBySide
    ? [
        {
          x: panel.x,
          y: panel.y,
          width: Math.floor((panel.width - gap) / 2),
          height: panel.height,
        },
        {
          x: panel.x + Math.ceil((panel.width + gap) / 2),
          y: panel.y,
          width: Math.floor((panel.width - gap) / 2),
          height: panel.height,
        },
      ]
    : [
        {
          x: panel.x,
          y: panel.y,
          width: panel.width,
          height: Math.floor((panel.height - gap) / 2),
        },
        {
          x: panel.x,
          y: panel.y + Math.ceil((panel.height + gap) / 2),
          width: panel.width,
          height: Math.floor((panel.height - gap) / 2),
        },
      ];
  return { safe, text, panel, charts, buttons: block.rects };
}

// ---------------------------------------------------------------- device pixels

export interface ViewSize {
  readonly width: number;
  readonly height: number;
}

/** Pure: sanitise and cap a raw devicePixelRatio. */
export function capPixelRatio(raw: number, max: number = RENDER.maxPixelRatio): number {
  return Number.isFinite(raw) && raw > 0 ? clamp(raw, 1, max) : 1;
}

/** Pure: canvas backing-store size for a CSS size, in whole device pixels. */
export function backingSize(cssWidth: number, cssHeight: number, pixelRatio: number): ViewSize {
  return {
    width: Math.max(1, Math.round(cssWidth * pixelRatio)),
    height: Math.max(1, Math.round(cssHeight * pixelRatio)),
  };
}

/** A board snapped to whole device pixels: every tile edge lands on a device-pixel boundary. */
export interface BoardMetrics {
  /** Top-left and size in CSS px (world units). */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** Tile size in CSS px (may be fractional on 2.625x screens) and in whole device px. */
  readonly tile: number;
  readonly tilePx: number;
  readonly cells: number;
}

/**
 * Pure: shrinks `board` (from computeGameLayout) so tiles are whole device pixels at `ratio`,
 * keeps it centred, and snaps its origin to the device-pixel grid.
 */
export function snapBoard(board: Rect, cells: number, ratio: number): BoardMetrics {
  const tilePx = Math.max(1, Math.floor((board.width / cells) * ratio + 1e-6));
  const size = (tilePx * cells) / ratio;
  const snap = (value: number): number => Math.round(value * ratio) / ratio;
  return {
    x: snap(board.x + (board.width - size) / 2),
    y: snap(board.y + (board.height - size) / 2),
    size,
    tile: tilePx / ratio,
    tilePx,
    cells,
  };
}

// ---------------------------------------------------------------- DOM helpers

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Reads env(safe-area-inset-*) through a hidden probe element (see style.css). */
export function readSafeAreaInsets(): Insets {
  if (typeof document === 'undefined') return ZERO_INSETS;
  let probe = document.getElementById('safe-area-probe');
  if (probe === null) {
    probe = document.createElement('div');
    probe.id = 'safe-area-probe';
    probe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(probe);
  }
  const style = getComputedStyle(probe);
  return {
    top: px(style.paddingTop),
    right: px(style.paddingRight),
    bottom: px(style.paddingBottom),
    left: px(style.paddingLeft),
  };
}

let touchSeen = false;

/** Call on the first touch event; touch hints then win even on hybrid laptops. */
export function noteTouch(): void {
  touchSeen = true;
}

/** True on touch-first devices (coarse pointer) or once a touch has been seen. */
export function prefersTouchUi(): boolean {
  if (touchSeen) return true;
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
}

/** Short vibration where supported (Android Chrome); a silent no-op elsewhere (iOS Safari). */
export function haptic(pattern: number | readonly number[]): void {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    if (typeof pattern === 'number') navigator.vibrate(pattern);
    else navigator.vibrate(pattern.slice());
  } catch {
    // Some browsers throw when vibration is blocked; haptics are optional.
  }
}

/** The in-game setting wins; 'system' follows prefers-reduced-motion. */
export function motionReduced(mode: 'system' | 'on' | 'off'): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return prefersReducedMotion();
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
