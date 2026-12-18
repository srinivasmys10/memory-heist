import type * as Phaser from 'phaser';
import { HEIST_RULES } from '../config/tiers';
import type { Palette } from '../config/palette';
import { corridorAxis, type Grid } from '../logic/grid';
import { cycleActive, cyclePeriod, type CycleSpec, type HazardMap } from '../logic/hazards';
import type { BoardMetrics } from '../ui/layout';
import { acrossRect, type TileRect } from './TileView';

interface DotGeometry {
  readonly x0: number;
  readonly y: number;
  readonly step: number;
  readonly r: number;
  readonly n: number;
}

interface DotStrip {
  readonly cycle: CycleSpec;
  readonly geom: DotGeometry;
  readonly color: number;
}

/** Static locked-door cycle reused for every plate link (never allocated per tick). */
const LOCKED_PLATE_CYCLE: Omit<CycleSpec, 'pos'> = { on: 0, off: 1, offset: 0 };

/**
 * Live door panels and laser beams, plus the glimpse timing glyphs:
 *   - a strip of dots under each door/laser, one per tick of its cycle starting at tick 0;
 *     filled = open (door) / on (laser). The current tick's dot is ringed.
 *   - a dotted line from each pressure plate to the door it opens, and a lock on that door.
 * Redrawn only when the tick or plate state changes, never per frame.
 */
export class HazardView {
  private readonly map: HazardMap;
  private readonly grid: Grid;
  private readonly palette: Palette;
  private readonly glyphs: Phaser.GameObjects.Graphics;
  private readonly live: Phaser.GameObjects.Graphics;
  private metrics: BoardMetrics | null = null;
  private tick = -1;
  private plateMask = -1;
  private showGlyphs = true;
  private dotStrips: DotStrip[] = [];
  private plateCycles: CycleSpec[] = [];
  private readonly scratch: TileRect = { x: 0, y: 0, w: 0, h: 0 };

  constructor(scene: Phaser.Scene, map: HazardMap, palette: Palette) {
    this.map = map;
    this.grid = map.grid;
    this.palette = palette;
    this.glyphs = scene.add.graphics();
    this.live = scene.add.graphics();
  }

  layout(metrics: BoardMetrics): void {
    this.metrics = metrics;
    this.rebuildCache();
    this.drawGlyphs();
    this.tick = -1;
  }

  /** Precomputes glyph geometry and plate door cycles once per layout (P1). */
  private rebuildCache(): void {
    const p = this.palette;
    this.dotStrips = [];
    for (const [cycles, color] of [
      [this.map.hazards.doors, p.doorDetail],
      [this.map.hazards.lasers, p.laser],
    ] as const) {
      for (const cycle of cycles) {
        const geom = this.dotGeometry(cycle);
        if (geom !== null) this.dotStrips.push({ cycle, geom, color });
      }
    }
    this.plateCycles = this.map.hazards.plates.map((link) => ({
      pos: link.door,
      ...LOCKED_PLATE_CYCLE,
    }));
  }

  setGlyphsVisible(visible: boolean): void {
    this.showGlyphs = visible;
    this.glyphs.setVisible(visible);
    this.tick = -1;
  }

  setVisible(visible: boolean): void {
    this.glyphs.setVisible(visible && this.showGlyphs);
    this.live.setVisible(visible);
  }

  setState(tick: number, plateMask: number): void {
    if (tick === this.tick && plateMask === this.plateMask) return;
    this.tick = tick;
    this.plateMask = plateMask;
    this.drawLive();
  }

  private tileRect(c: CycleSpec, a0: number, a1: number, b0: number, b1: number): TileRect | null {
    const m = this.metrics;
    if (m === null) return null;
    const r = acrossRect(corridorAxis(this.grid, c.pos.x, c.pos.y), a0, a1, b0, b1, this.scratch);
    const out = this.scratch;
    out.x = m.x + (c.pos.x + r.x) * m.tile;
    out.y = m.y + (c.pos.y + r.y) * m.tile;
    out.w = r.w * m.tile;
    out.h = r.h * m.tile;
    return out;
  }

  private drawPanel(g: Phaser.GameObjects.Graphics, c: CycleSpec, locked: boolean): void {
    const m = this.metrics;
    const r = this.tileRect(c, 0.12, 0.88, 0.32, 0.68);
    if (m === null || r === null) return;
    const p = this.palette;
    g.fillStyle(p.door, 1).fillRoundedRect(r.x, r.y, r.w, r.h, m.tile * 0.06);
    g.lineStyle(Math.max(1, m.tile * 0.04), p.doorDetail, 1).strokeRoundedRect(
      r.x,
      r.y,
      r.w,
      r.h,
      m.tile * 0.06,
    );
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    if (locked) {
      // Padlock: body + shackle (shape, not colour, marks a plate door).
      const s = m.tile * 0.12;
      g.fillStyle(p.doorDetail, 1).fillRect(cx - s, cy - s * 0.4, s * 2, s * 1.4);
      g.lineStyle(Math.max(1, m.tile * 0.035), p.doorDetail, 1).strokeCircle(
        cx,
        cy - s * 0.5,
        s * 0.7,
      );
    } else {
      g.lineStyle(Math.max(1, m.tile * 0.03), p.doorDetail, 0.8);
      const horizontal = r.w >= r.h;
      for (const f of [-0.2, 0.2]) {
        if (horizontal) g.lineBetween(cx + f * r.w, r.y + 2, cx + f * r.w, r.y + r.h - 2);
        else g.lineBetween(r.x + 2, cy + f * r.h, r.x + r.w - 2, cy + f * r.h);
      }
    }
  }

  private drawBeam(g: Phaser.GameObjects.Graphics, c: CycleSpec): void {
    const m = this.metrics;
    const glow = this.tileRect(c, 0.16, 0.84, 0.42, 0.58);
    if (m === null || glow === null) return;
    const p = this.palette;
    g.fillStyle(p.laser, 0.28).fillRect(glow.x, glow.y, glow.w, glow.h);
    // Dashed core: a pattern, not just colour, marks an active laser.
    const horizontal = glow.w >= glow.h;
    const length = horizontal ? glow.w : glow.h;
    const dash = m.tile * 0.12;
    const thick = Math.max(1.5, m.tile * 0.06);
    g.fillStyle(p.laser, 1);
    for (let d = 0; d < length; d += dash * 1.7) {
      const len = Math.min(dash, length - d);
      if (horizontal) g.fillRect(glow.x + d, glow.y + glow.h / 2 - thick / 2, len, thick);
      else g.fillRect(glow.x + glow.w / 2 - thick / 2, glow.y + d, thick, len);
    }
  }

  private dotGeometry(c: CycleSpec): DotGeometry | null {
    const m = this.metrics;
    const n = cyclePeriod(c);
    if (m === null || n < 2 || n > HEIST_RULES.maxGlyphTicks) return null;
    const span = m.tile * 0.76;
    const step = span / n;
    return {
      x0: m.x + c.pos.x * m.tile + (m.tile - span) / 2 + step / 2,
      y: m.y + (c.pos.y + 0.9) * m.tile,
      step,
      r: Math.max(1.2, Math.min(step * 0.32, m.tile * 0.05)),
      n,
    };
  }

  private drawGlyphs(): void {
    const g = this.glyphs;
    const m = this.metrics;
    g.clear();
    if (m === null) return;
    const p = this.palette;
    for (const { cycle, geom: d, color } of this.dotStrips) {
      for (let k = 0; k < d.n; k++) {
        const x = d.x0 + k * d.step;
        if (cycleActive(cycle, k)) g.fillStyle(color, 1).fillCircle(x, d.y, d.r);
        else g.lineStyle(1, color, 0.9).strokeCircle(x, d.y, d.r);
      }
    }
    // Plate -> door links (dotted line).
    for (const link of this.map.hazards.plates) {
      const ax = m.x + (link.plate.x + 0.5) * m.tile;
      const ay = m.y + (link.plate.y + 0.5) * m.tile;
      const bx = m.x + (link.door.x + 0.5) * m.tile;
      const by = m.y + (link.door.y + 0.5) * m.tile;
      const dist = Math.hypot(bx - ax, by - ay);
      const dots = Math.max(2, Math.floor(dist / (m.tile * 0.35)));
      g.fillStyle(p.plate, 0.9);
      for (let i = 1; i < dots; i++)
        g.fillCircle(
          ax + ((bx - ax) * i) / dots,
          ay + ((by - ay) * i) / dots,
          Math.max(1, m.tile * 0.04),
        );
    }
  }

  private drawLive(): void {
    const g = this.live;
    g.clear();
    if (this.metrics === null) return;
    const t = this.tick;
    const hz = this.map.hazards;
    for (const c of hz.doors) if (!cycleActive(c, t)) this.drawPanel(g, c, false);
    this.plateCycles.forEach((c, i) => {
      if ((this.plateMask & (1 << i)) === 0) this.drawPanel(g, c, true);
    });
    for (const c of hz.lasers) if (cycleActive(c, t)) this.drawBeam(g, c);
    if (!this.showGlyphs) return;
    for (const { geom: d, color } of this.dotStrips) {
      const k = ((t % d.n) + d.n) % d.n;
      g.lineStyle(1.5, color, 1).strokeCircle(d.x0 + k * d.step, d.y, d.r + 2);
    }
  }
}
