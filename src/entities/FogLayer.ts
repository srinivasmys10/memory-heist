import type * as Phaser from 'phaser';
import { FOG } from '../config/constants';
import { HEIST_RULES } from '../config/tiers';
import type { Palette } from '../config/palette';
import type { BoardMetrics } from '../ui/layout';

export type RevealKind = 'wall' | 'door' | 'laser';

/**
 * The dark. Covers the board during blackout/execute so walls and hazards are invisible.
 * Only these show through: a faint outline of the player's own tile; briefly outlined walls,
 * doors or lasers the player bumped into or tripped (pooled, fading over wallRevealMs); and,
 * when awareness cues are on, a soft footstep ripple around the PLAYER's tile when a guard is
 * close (it never shows where the guard is).
 */
export class FogLayer {
  private readonly scene: Phaser.Scene;
  private readonly palette: Palette;
  private readonly cover: Phaser.GameObjects.Graphics;
  private readonly tileGlow: Phaser.GameObjects.Graphics;
  private readonly reveals: Phaser.GameObjects.Graphics[] = [];
  private readonly revealTiles: { col: number; row: number; kind: RevealKind }[] = [];
  private readonly ripples: Phaser.GameObjects.Graphics[] = [];
  private nextRipple = 0;
  private nextReveal = 0;
  private metrics: BoardMetrics | null = null;
  private glowCol = 0;
  private glowRow = 0;
  private darkness = 0;

  constructor(scene: Phaser.Scene, palette: Palette) {
    this.scene = scene;
    this.palette = palette;
    this.cover = scene.add.graphics();
    this.tileGlow = scene.add.graphics();
    for (let i = 0; i < FOG.revealPool; i++) {
      this.reveals.push(scene.add.graphics().setAlpha(0));
      this.revealTiles.push({ col: -1, row: -1, kind: 'wall' });
    }
    for (let i = 0; i < FOG.ripplePool; i++) this.ripples.push(scene.add.graphics().setAlpha(0));
    this.setDarkness(0);
  }

  layout(metrics: BoardMetrics): void {
    this.metrics = metrics;
    this.cover.clear();
    // 1 px overscan hides any sub-pixel seam at the board edge.
    this.cover
      .fillStyle(this.palette.fog, 1)
      .fillRect(metrics.x - 1, metrics.y - 1, metrics.size + 2, metrics.size + 2);
    this.drawTileGlow();
    this.reveals.forEach((g, i) => {
      const tile = this.revealTiles[i];
      if (tile !== undefined && tile.col >= 0) this.drawReveal(g, tile.col, tile.row, tile.kind);
    });
  }

  /** 0 = lit room, 1 = full dark. */
  setDarkness(value: number): void {
    const v = Math.min(1, Math.max(0, value));
    if (v === this.darkness) return;
    this.darkness = v;
    this.cover.setAlpha(v);
    this.tileGlow.setAlpha(v * FOG.playerTileAlpha);
  }

  get currentDarkness(): number {
    return this.darkness;
  }

  markPlayerTile(col: number, row: number): void {
    this.glowCol = col;
    this.glowRow = row;
    this.drawTileGlow();
  }

  /** Faint outline of a bumped wall/door or tripped laser, fading out. */
  reveal(col: number, row: number, kind: RevealKind): void {
    const m = this.metrics;
    if (m === null || col < 0 || row < 0 || col >= m.cells || row >= m.cells) return;
    const index = this.nextReveal;
    this.nextReveal = (index + 1) % this.reveals.length;
    const g = this.reveals[index];
    const tile = this.revealTiles[index];
    if (g === undefined || tile === undefined) return;
    tile.col = col;
    tile.row = row;
    tile.kind = kind;
    this.drawReveal(g, col, row, kind);
    this.scene.tweens.killTweensOf(g);
    g.setAlpha(FOG.revealAlpha);
    this.scene.tweens.add({
      targets: g,
      alpha: 0,
      duration: HEIST_RULES.wallRevealMs,
      ease: 'Sine.easeIn',
      onComplete: () => {
        tile.col = -1;
      },
    });
  }

  /** Footstep cue: a soft ring expanding from the player's tile (a fade only under reduced motion). */
  ripple(col: number, row: number, reducedMotion: boolean): void {
    const m = this.metrics;
    const g = this.ripples[this.nextRipple];
    if (m === null || g === undefined) return;
    this.nextRipple = (this.nextRipple + 1) % this.ripples.length;
    g.clear();
    g.lineStyle(Math.max(1.5, m.tile * 0.05), this.palette.cue, 1).strokeCircle(0, 0, m.tile * 0.5);
    g.setPosition(m.x + (col + 0.5) * m.tile, m.y + (row + 0.5) * m.tile);
    this.scene.tweens.killTweensOf(g);
    g.setAlpha(0.7).setScale(reducedMotion ? 1.2 : 0.8);
    this.scene.tweens.add({
      targets: g,
      alpha: 0,
      scale: reducedMotion ? 1.2 : 1.9,
      duration: FOG.rippleMs,
      ease: 'Sine.easeOut',
    });
  }

  clearReveals(): void {
    for (const g of this.ripples) {
      this.scene.tweens.killTweensOf(g);
      g.setAlpha(0);
    }
    this.reveals.forEach((g, i) => {
      this.scene.tweens.killTweensOf(g);
      g.setAlpha(0);
      const tile = this.revealTiles[i];
      if (tile !== undefined) tile.col = -1;
    });
  }

  private drawTileGlow(): void {
    const m = this.metrics;
    if (m === null) return;
    const inset = Math.max(1.5, m.tile * 0.06);
    const size = m.tile - inset * 2;
    this.tileGlow.clear();
    this.tileGlow
      .lineStyle(Math.max(1.5, m.tile * 0.05), this.palette.playerTile, 1)
      .strokeRoundedRect(
        m.x + this.glowCol * m.tile + inset,
        m.y + this.glowRow * m.tile + inset,
        size,
        size,
        m.tile * 0.16,
      );
  }

  private drawReveal(
    g: Phaser.GameObjects.Graphics,
    col: number,
    row: number,
    kind: RevealKind,
  ): void {
    const m = this.metrics;
    if (m === null) return;
    const inset = m.tile * 0.12;
    const size = m.tile - inset * 2;
    const x = m.x + col * m.tile + inset;
    const y = m.y + row * m.tile + inset;
    const stroke = Math.max(1.5, m.tile * 0.06);
    g.clear();
    if (kind === 'laser') {
      // A dashed line: shape (not just colour) says "laser".
      const cy = y + size / 2;
      g.fillStyle(this.palette.laser, 1);
      for (let d = 0; d < size; d += m.tile * 0.2)
        g.fillRect(x + d, cy - stroke / 2, Math.min(m.tile * 0.12, size - d), stroke);
      return;
    }
    const color = this.palette.wallReveal;
    g.fillStyle(color, 0.12).fillRoundedRect(x, y, size, size, m.tile * 0.14);
    g.lineStyle(stroke, color, 1).strokeRoundedRect(x, y, size, size, m.tile * 0.14);
    if (kind === 'door') {
      // Two slats: a shut door rather than a wall.
      g.lineBetween(x + size * 0.38, y + size * 0.2, x + size * 0.38, y + size * 0.8);
      g.lineBetween(x + size * 0.62, y + size * 0.2, x + size * 0.62, y + size * 0.8);
    }
  }
}
