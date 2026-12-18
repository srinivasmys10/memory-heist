/**
 * Canvas 2D tile drawing, in device pixels. Every tile kind has a distinct SHAPE (not colour
 * alone): door = jambs (+ slatted panel when shut, HazardView), laser = emitters (+ dashed
 * beam when on, HazardView), loot = cut gem,
 * exit = doorway with arrow, start = ring, plate = nested squares, vent = slatted grille.
 */
import { cssColor, cssRgba, type Palette } from '../config/palette';
import { Tile, corridorAxis, tileAt, type Grid, type TileKind } from '../logic/grid';

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function line(ctx: Ctx, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function drawFloor(ctx: Ctx, x: number, y: number, s: number, alt: boolean, p: Palette): void {
  ctx.fillStyle = cssColor(alt ? p.floorAlt : p.floor);
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = cssRgba(p.floorLine, 0.55);
  ctx.lineWidth = Math.max(1, Math.round(s * 0.03));
  ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
}

function drawWall(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  ctx.fillStyle = cssColor(p.wall);
  ctx.fillRect(x, y, s, s);
  const inset = s * 0.12;
  ctx.strokeStyle = cssColor(p.wallEdge);
  ctx.lineWidth = Math.max(1, s * 0.05);
  roundRect(ctx, x + inset, y + inset, s - inset * 2, s - inset * 2, s * 0.14);
  ctx.stroke();
}

type Axis = 'horizontal' | 'vertical' | null;

/** Reusable rect (tile fractions) so drawing a room allocates nothing per tile. */
export interface TileRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const JAMB_RANGES: readonly (readonly [number, number])[] = [
  [0, 0.14],
  [0.86, 1],
];
const EMITTER_RANGES: readonly (readonly [number, number])[] = [
  [0.04, 0.18],
  [0.82, 0.96],
];

/**
 * Rect in tile fractions, with `a0..a1` measured ACROSS the corridor and `b0..b1` ALONG it.
 * For a vertical corridor (walls left and right) "across" is x; for a horizontal one it is y.
 * Pass `out` to reuse a scratch rect instead of allocating.
 */
export function acrossRect(
  axis: Axis,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  out: TileRect = { x: 0, y: 0, w: 0, h: 0 },
): TileRect {
  if (axis === 'horizontal') {
    out.x = b0;
    out.y = a0;
    out.w = b1 - b0;
    out.h = a1 - a0;
  } else {
    out.x = a0;
    out.y = b0;
    out.w = a1 - a0;
    out.h = b1 - b0;
  }
  return out;
}

/** Static door frame: two jambs against the walls. The panel is drawn live by HazardView. */
function drawDoor(
  ctx: Ctx,
  x: number,
  y: number,
  s: number,
  axis: Axis,
  p: Palette,
  scratch: TileRect,
): void {
  ctx.fillStyle = cssColor(p.doorDetail);
  for (const [a0, a1] of JAMB_RANGES) {
    const r = acrossRect(axis, a0, a1, 0.3, 0.7, scratch);
    roundRect(ctx, x + r.x * s, y + r.y * s, r.w * s, r.h * s, s * 0.04);
    ctx.fill();
  }
  ctx.strokeStyle = cssRgba(p.doorDetail, 0.35);
  ctx.lineWidth = Math.max(1, s * 0.03);
  const t = acrossRect(axis, 0.14, 0.86, 0.5, 0.5, scratch);
  line(ctx, x + t.x * s, y + t.y * s, x + (t.x + t.w) * s, y + (t.y + t.h) * s);
}

/** Static laser emitters against the walls. The beam is drawn live by HazardView. */
function drawLaser(
  ctx: Ctx,
  x: number,
  y: number,
  s: number,
  axis: Axis,
  p: Palette,
  scratch: TileRect,
): void {
  ctx.fillStyle = cssColor(p.laser);
  for (const [a0, a1] of EMITTER_RANGES) {
    const r = acrossRect(axis, a0, a1, 0.38, 0.62, scratch);
    roundRect(ctx, x + r.x * s, y + r.y * s, r.w * s, r.h * s, s * 0.04);
    ctx.fill();
  }
}

function drawLoot(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  const cx = x + s / 2;
  const top = y + s * 0.22;
  const girdle = y + s * 0.42;
  const bottom = y + s * 0.8;
  const half = s * 0.28;
  ctx.fillStyle = cssRgba(p.loot, 0.22);
  ctx.beginPath();
  ctx.arc(cx, y + s * 0.5, s * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = cssColor(p.loot);
  ctx.beginPath();
  ctx.moveTo(cx - half * 0.55, top);
  ctx.lineTo(cx + half * 0.55, top);
  ctx.lineTo(cx + half, girdle);
  ctx.lineTo(cx, bottom);
  ctx.lineTo(cx - half, girdle);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = cssRgba(p.lootDetail, 0.6);
  ctx.lineWidth = Math.max(1, s * 0.035);
  ctx.lineJoin = 'round';
  ctx.stroke();
  line(ctx, cx - half, girdle, cx + half, girdle);
  line(ctx, cx, bottom, cx - half * 0.25, girdle);
  line(ctx, cx, bottom, cx + half * 0.25, girdle);
}

function drawExit(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  const inset = s * 0.16;
  ctx.fillStyle = cssRgba(p.exit, 0.18);
  roundRect(ctx, x + inset, y + inset, s - inset * 2, s - inset * 2, s * 0.12);
  ctx.fill();
  ctx.strokeStyle = cssColor(p.exit);
  ctx.lineWidth = Math.max(1.5, s * 0.07);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  const cy = y + s / 2;
  line(ctx, x + s * 0.32, cy, x + s * 0.66, cy);
  ctx.beginPath();
  ctx.moveTo(x + s * 0.54, cy - s * 0.12);
  ctx.lineTo(x + s * 0.68, cy);
  ctx.lineTo(x + s * 0.54, cy + s * 0.12);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function drawStart(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  ctx.strokeStyle = cssRgba(p.start, 0.75);
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s / 2, s * 0.34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = cssRgba(p.start, 0.75);
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s / 2, s * 0.06, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlate(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  ctx.fillStyle = cssRgba(p.plate, 0.45);
  roundRect(ctx, x + s * 0.18, y + s * 0.18, s * 0.64, s * 0.64, s * 0.08);
  ctx.fill();
  ctx.strokeStyle = cssColor(p.plate);
  ctx.lineWidth = Math.max(1, s * 0.05);
  roundRect(ctx, x + s * 0.32, y + s * 0.32, s * 0.36, s * 0.36, s * 0.05);
  ctx.stroke();
}

function drawVent(ctx: Ctx, x: number, y: number, s: number, p: Palette): void {
  const inset = s * 0.16;
  ctx.fillStyle = cssRgba(p.vent, 0.3);
  roundRect(ctx, x + inset, y + inset, s - inset * 2, s - inset * 2, s * 0.14);
  ctx.fill();
  ctx.strokeStyle = cssColor(p.vent);
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.stroke();
  for (let i = 1; i <= 3; i++) {
    const ly = y + inset + ((s - inset * 2) * i) / 4;
    line(ctx, x + inset * 1.8, ly, x + s - inset * 1.8, ly);
  }
}

/** Draws one tile. `x`, `y`, `size` in device pixels. */
export function drawTile(
  ctx: Ctx,
  kind: TileKind,
  x: number,
  y: number,
  size: number,
  alt: boolean,
  palette: Palette,
  axis: Axis = null,
  scratch: TileRect = { x: 0, y: 0, w: 0, h: 0 },
): void {
  if (kind === Tile.Wall) {
    drawWall(ctx, x, y, size, palette);
    return;
  }
  drawFloor(ctx, x, y, size, alt, palette);
  switch (kind) {
    case Tile.Door:
      drawDoor(ctx, x, y, size, axis, palette, scratch);
      break;
    case Tile.Laser:
      drawLaser(ctx, x, y, size, axis, palette, scratch);
      break;
    case Tile.Loot:
      drawLoot(ctx, x, y, size, palette);
      break;
    case Tile.Exit:
      drawExit(ctx, x, y, size, palette);
      break;
    case Tile.Start:
      drawStart(ctx, x, y, size, palette);
      break;
    case Tile.Plate:
      drawPlate(ctx, x, y, size, palette);
      break;
    case Tile.Vent:
      drawVent(ctx, x, y, size, palette);
      break;
    case Tile.Floor:
      break;
  }
}

/** Draws the whole room into a canvas of (grid.width * tilePx) square device pixels. */
export function drawRoom(ctx: Ctx, grid: Grid, tilePx: number, palette: Palette): void {
  ctx.clearRect(0, 0, grid.width * tilePx, grid.height * tilePx);
  const scratch: TileRect = { x: 0, y: 0, w: 0, h: 0 };
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const kind = tileAt(grid, x, y);
      const axis = kind === Tile.Door || kind === Tile.Laser ? corridorAxis(grid, x, y) : null;
      drawTile(
        ctx,
        kind,
        x * tilePx,
        y * tilePx,
        tilePx,
        (x + y) % 2 === 1,
        palette,
        axis,
        scratch,
      );
    }
  }
}
