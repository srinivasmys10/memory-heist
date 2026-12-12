import * as Phaser from 'phaser';
import { INPUT, UI } from '../config/constants';
import type { Palette } from '../config/palette';
import { DIR_ANGLES, type Direction } from '../logic/grid';
import { HoldRepeater } from '../logic/input';
import type { Rect } from './layout';

/** Grid slot (column, row) of each arrow in the 3x3 pad. */
const SLOTS: Readonly<Record<Direction, readonly [number, number]>> = {
  up: [1, 0],
  left: [0, 1],
  right: [2, 1],
  down: [1, 2],
};
const ORDER: readonly Direction[] = ['up', 'left', 'right', 'down'];

/** One arrow key. Its hit area is the full cell (>= 56 px); the drawn key is slightly inset. */
class DpadKey extends Phaser.GameObjects.Container {
  readonly dir: Direction;
  private readonly graphics: Phaser.GameObjects.Graphics;
  private readonly palette: Palette;
  private keySize: number = UI.minTouchTarget;
  private pressed = false;

  constructor(scene: Phaser.Scene, direction: Direction, palette: Palette) {
    super(scene, 0, 0);
    this.dir = direction;
    this.palette = palette;
    this.graphics = new Phaser.GameObjects.Graphics(scene);
    this.graphics.setAngle(DIR_ANGLES[direction]);
    this.add(this.graphics);
    this.setSize(this.keySize, this.keySize);
    this.setInteractive({
      hitArea: new Phaser.Geom.Rectangle(0, 0, this.keySize, this.keySize),
      hitAreaCallback: (area: Phaser.Geom.Rectangle, x: number, y: number) => area.contains(x, y),
      useHandCursor: true,
    });
    scene.add.existing(this);
  }

  setCell(centerX: number, centerY: number, size: number): void {
    this.keySize = size;
    this.setPosition(centerX, centerY).setSize(size, size);
    const area: unknown = this.input?.hitArea;
    if (area instanceof Phaser.Geom.Rectangle) area.setTo(0, 0, size, size);
    this.redraw();
  }

  setPressed(pressed: boolean): void {
    if (this.pressed === pressed) return;
    this.pressed = pressed;
    this.redraw();
  }

  private redraw(): void {
    const p = this.palette;
    const g = this.graphics;
    const s = this.keySize - 6;
    const r = Math.min(UI.buttonRadius, s / 3);
    g.clear();
    g.fillStyle(this.pressed ? p.amber : p.panel, this.pressed ? 1 : 0.9);
    g.fillRoundedRect(-s / 2, -s / 2, s, s, r);
    g.lineStyle(1.5, this.pressed ? p.amberSoft : p.panelEdge, 0.9);
    g.strokeRoundedRect(-s / 2, -s / 2, s, s, r);
    // Arrow drawn pointing up; the graphics' rotation turns it to the key's direction.
    const a = s * 0.22;
    g.fillStyle(this.pressed ? p.textOnAccent : p.amber, 1);
    g.fillTriangle(0, -a, -a, a * 0.6, a, a * 0.6);
  }
}

/**
 * On-screen D-pad: press = one step, hold = repeat (same pacing as keyboard auto-repeat).
 * Sliding a finger off a key releases it.
 */
export class Dpad {
  private readonly keys: DpadKey[];
  private readonly repeater = new HoldRepeater(INPUT.holdRepeatDelayMs, INPUT.holdRepeatIntervalMs);
  private readonly onDirection: (dir: Direction) => void;
  private readonly scene: Phaser.Scene;
  private visible = true;

  constructor(scene: Phaser.Scene, palette: Palette, onDirection: (dir: Direction) => void) {
    this.scene = scene;
    this.onDirection = onDirection;
    this.keys = ORDER.map((dir) => {
      const key = new DpadKey(scene, dir, palette);
      key.on('pointerdown', () => {
        this.press(key);
      });
      key.on('pointerup', () => {
        this.release(key);
      });
      key.on('pointerout', () => {
        this.release(key);
      });
      return key;
    });
  }

  layout(area: Rect, cell: number): void {
    for (const key of this.keys) {
      const [col, row] = SLOTS[key.dir];
      key.setCell(area.x + (col + 0.5) * cell, area.y + (row + 0.5) * cell, cell);
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const key of this.keys) key.setVisible(visible);
    if (!visible) this.releaseAll();
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** Call every frame; emits hold-repeat steps. */
  update(now: number): void {
    const dir = this.repeater.update(now);
    if (dir !== null) this.onDirection(dir);
  }

  releaseAll(): void {
    this.repeater.release();
    for (const key of this.keys) key.setPressed(false);
  }

  private press(key: DpadKey): void {
    for (const other of this.keys) other.setPressed(other === key);
    this.onDirection(this.repeater.press(key.dir, this.scene.time.now));
  }

  private release(key: DpadKey): void {
    key.setPressed(false);
    this.repeater.release(key.dir);
  }
}
