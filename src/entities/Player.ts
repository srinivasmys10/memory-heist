import type * as Phaser from 'phaser';
import { INPUT } from '../config/constants';
import type { Palette } from '../config/palette';
import { DIR_ANGLES, DIR_VECTORS, type Direction } from '../logic/grid';

/**
 * The thief: a warm round token with a facing notch. Moves are eased tweens between tile
 * centres; under reduced motion they are instant and bumps become a brief fade instead.
 */
export class Player {
  private readonly scene: Phaser.Scene;
  private readonly body: Phaser.GameObjects.Graphics;
  private readonly palette: Palette;
  private tileSize = 1;
  private homeX = 0;
  private homeY = 0;

  constructor(scene: Phaser.Scene, palette: Palette) {
    this.scene = scene;
    this.palette = palette;
    this.body = scene.add.graphics();
  }

  /** Redraws for a new tile size (drawn facing up around 0,0; rotation gives the facing). */
  resize(tileSize: number): void {
    this.tileSize = tileSize;
    const p = this.palette;
    const r = tileSize * 0.3;
    const g = this.body;
    g.clear();
    g.fillStyle(p.player, 0.14).fillCircle(0, 0, r * 1.75);
    g.fillStyle(p.player, 1).fillCircle(0, 0, r);
    g.lineStyle(Math.max(1.5, r * 0.14), p.playerEdge, 1).strokeCircle(0, 0, r);
    g.fillStyle(p.playerEdge, 1).fillTriangle(
      0,
      -r * 0.82,
      -r * 0.4,
      -r * 0.18,
      r * 0.4,
      -r * 0.18,
    );
  }

  /** Places instantly (start, resize, restore). */
  snapTo(x: number, y: number): void {
    this.scene.tweens.killTweensOf(this.body);
    this.homeX = x;
    this.homeY = y;
    this.body.setPosition(x, y).setAlpha(1);
  }

  face(dir: Direction): void {
    this.body.setAngle(DIR_ANGLES[dir]);
  }

  moveTo(x: number, y: number, dir: Direction, reducedMotion: boolean): void {
    this.face(dir);
    if (reducedMotion) {
      this.snapTo(x, y);
      return;
    }
    this.scene.tweens.killTweensOf(this.body);
    this.body.setPosition(this.homeX, this.homeY).setAlpha(1);
    this.homeX = x;
    this.homeY = y;
    this.scene.tweens.add({
      targets: this.body,
      x,
      y,
      duration: INPUT.stepTweenMs,
      ease: 'Sine.easeOut',
    });
  }

  /** Soft feedback for walking into a wall: a small nudge and settle, never a shake. */
  bump(dir: Direction, reducedMotion: boolean): void {
    this.face(dir);
    this.scene.tweens.killTweensOf(this.body);
    this.body.setPosition(this.homeX, this.homeY).setAlpha(1);
    if (reducedMotion) {
      this.scene.tweens.add({
        targets: this.body,
        alpha: { from: 0.45, to: 1 },
        duration: INPUT.bumpTweenMs * 2,
        ease: 'Sine.easeOut',
      });
      return;
    }
    const d = DIR_VECTORS[dir];
    const nudge = this.tileSize * INPUT.bumpNudge;
    this.scene.tweens.add({
      targets: this.body,
      x: this.homeX + d.x * nudge,
      y: this.homeY + d.y * nudge,
      duration: INPUT.bumpTweenMs,
      ease: 'Sine.easeOut',
      yoyo: true,
    });
  }

  setVisible(visible: boolean): void {
    this.body.setVisible(visible);
  }
}
