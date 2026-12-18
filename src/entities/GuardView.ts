import type * as Phaser from 'phaser';
import { TYPE } from '../config/constants';
import type { Palette } from '../config/palette';
import { DIR_ANGLES, type Vec } from '../logic/grid';
import { cycleTicks, guardPose, ticksAtRouteIndex, visionTiles, type Guard } from '../logic/guards';
import type { HazardMap } from '../logic/hazards';
import { addText } from '../ui/display';
import type { BoardMetrics } from '../ui/layout';

interface GuardParts {
  readonly guard: Guard;
  readonly token: Phaser.GameObjects.Graphics;
  readonly letter: Phaser.GameObjects.Text;
  /** Timing labels at the two ends of the patrol: "A 3, 11…". */
  readonly ends: readonly Phaser.GameObjects.Text[];
}

function endLabel(guard: Guard, index: number, cycle: number): string {
  const ticks = ticksAtRouteIndex(guard, index);
  const first = ticks[0];
  if (first === undefined) return '';
  return `${guard.id} ${first}, ${first + cycle}…`;
}

/**
 * Guards for the glimpse, the lights-up ending and the result replay: patrol lines with
 * end caps, end-of-route tick labels, and the guard tokens (lettered) with vision cones.
 * Never shown during the dark execute phase.
 */
export class GuardView {
  private readonly map: HazardMap;
  private readonly palette: Palette;
  private readonly routes: Phaser.GameObjects.Graphics;
  private readonly cones: Phaser.GameObjects.Graphics;
  private readonly parts: GuardParts[];
  private readonly coneTiles: number[] = [];
  private metrics: BoardMetrics | null = null;
  private tick = Number.NaN;
  private routesVisible = true;
  private visible = true;

  constructor(scene: Phaser.Scene, map: HazardMap, palette: Palette) {
    this.map = map;
    this.palette = palette;
    this.routes = scene.add.graphics();
    this.cones = scene.add.graphics();
    this.parts = map.hazards.guards.map((guard) => {
      const cycle = cycleTicks(guard);
      const ends = [0, guard.path.length - 1].map((index) =>
        addText(scene, endLabel(guard, index, cycle), TYPE.body, palette.text, true)
          .setOrigin(0.5)
          .setBackgroundColor(palette.labelBg)
          .setPadding(4, 1, 4, 1),
      );
      return {
        guard,
        token: scene.add.graphics(),
        letter: addText(scene, guard.id, TYPE.body, palette.guardEdge, true).setOrigin(0.5),
        ends,
      };
    });
  }

  get hasGuards(): boolean {
    return this.parts.length > 0;
  }

  layout(metrics: BoardMetrics): void {
    this.metrics = metrics;
    this.drawRoutes();
    const tick = this.tick;
    this.tick = Number.NaN;
    this.setTick(Number.isNaN(tick) ? 0 : tick);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.applyVisibility();
  }

  setRoutesVisible(visible: boolean): void {
    if (visible === this.routesVisible) return;
    this.routesVisible = visible;
    this.applyVisibility();
  }

  setTick(tick: number): void {
    if (tick === this.tick) return;
    this.tick = tick;
    const m = this.metrics;
    if (m === null) return;
    const p = this.palette;
    const c = this.cones;
    c.clear();
    const w = this.map.grid.width;
    for (const part of this.parts) {
      const pose = guardPose(part.guard, tick);
      this.coneTiles.length = 0;
      visionTiles(this.map.grid, pose, part.guard.vision, this.coneTiles);
      c.fillStyle(p.guardCone, 0.26);
      for (const i of this.coneTiles) {
        const x = i % w;
        const y = (i - x) / w;
        c.fillRect(m.x + x * m.tile + 1, m.y + y * m.tile + 1, m.tile - 2, m.tile - 2);
      }
      const cx = m.x + (pose.pos.x + 0.5) * m.tile;
      const cy = m.y + (pose.pos.y + 0.5) * m.tile;
      const r = Math.max(m.tile * 0.34, 11);
      const g = part.token;
      g.clear();
      g.fillStyle(p.guard, 1).fillCircle(0, 0, r);
      g.lineStyle(Math.max(1.5, r * 0.14), p.guardEdge, 1).strokeCircle(0, 0, r);
      // Facing notch on the rim (drawn pointing up; rotation turns it).
      g.fillStyle(p.guardEdge, 1).fillTriangle(
        0,
        -r * 1.25,
        -r * 0.35,
        -r * 0.8,
        r * 0.35,
        -r * 0.8,
      );
      g.setPosition(cx, cy).setAngle(DIR_ANGLES[pose.facing]);
      part.letter.setPosition(cx, cy);
    }
  }

  private center(p: Vec): { x: number; y: number } {
    const m = this.metrics;
    if (m === null) return { x: 0, y: 0 };
    return { x: m.x + (p.x + 0.5) * m.tile, y: m.y + (p.y + 0.5) * m.tile };
  }

  private drawRoutes(): void {
    const g = this.routes;
    const m = this.metrics;
    g.clear();
    if (m === null) return;
    const p = this.palette;
    const thick = Math.max(2, m.tile * 0.08);
    for (const part of this.parts) {
      const path = part.guard.path;
      g.lineStyle(thick, p.guardRoute, 0.75);
      g.beginPath();
      path.forEach((tile, i) => {
        const c = this.center(tile);
        if (i === 0) g.moveTo(c.x, c.y);
        else g.lineTo(c.x, c.y);
      });
      g.strokePath();
      // Out-and-back: an arrowhead at each end pointing outward, plus an end ring.
      const first = path[0];
      const second = path[1];
      const last = path[path.length - 1];
      const beforeLast = path[path.length - 2];
      if (
        first === undefined ||
        second === undefined ||
        last === undefined ||
        beforeLast === undefined
      )
        continue;
      for (const [end, prev] of [
        [first, second],
        [last, beforeLast],
      ] as const) {
        const e = this.center(end);
        const q = this.center(prev);
        const dx = e.x - q.x;
        const dy = e.y - q.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const s = m.tile * 0.22;
        const tipX = e.x + ux * s * 0.6;
        const tipY = e.y + uy * s * 0.6;
        g.fillStyle(p.guardRoute, 0.95).fillTriangle(
          tipX,
          tipY,
          tipX - ux * s - uy * s * 0.7,
          tipY - uy * s + ux * s * 0.7,
          tipX - ux * s + uy * s * 0.7,
          tipY - uy * s - ux * s * 0.7,
        );
        g.lineStyle(Math.max(1.5, thick * 0.6), p.guardRoute, 0.9).strokeCircle(
          e.x,
          e.y,
          m.tile * 0.2,
        );
      }
      [first, last].forEach((end, i) => {
        const label = part.ends[i];
        if (label === undefined) return;
        const c = this.center(end);
        const above = end.y > 0 ? -1 : 1;
        const y = Math.min(
          m.y + m.size - label.height / 2,
          Math.max(m.y + label.height / 2, c.y + above * m.tile * 0.62),
        );
        const x = Math.min(m.x + m.size - label.width / 2, Math.max(m.x + label.width / 2, c.x));
        label.setPosition(x, y);
      });
    }
  }

  private applyVisibility(): void {
    const v = this.visible;
    this.routes.setVisible(v && this.routesVisible);
    this.cones.setVisible(v);
    for (const part of this.parts) {
      part.token.setVisible(v);
      part.letter.setVisible(v);
      for (const end of part.ends) end.setVisible(v && this.routesVisible && end.text !== '');
    }
  }
}
