import type * as Phaser from 'phaser';
import { TYPE } from '../config/constants';
import type { Palette } from '../config/palette';
import type { Direction } from '../logic/grid';
import type { Settings } from '../logic/profile';
import { Button } from './Button';
import { addText } from './display';
import { Dpad } from './Dpad';
import { computeHudLayout, type Orientation, type Rect } from './layout';

export interface HudCallbacks {
  readonly onPause: () => void;
  readonly onAction: () => void;
  readonly onDirection: (dir: Direction) => void;
}

const RING_MAX = 56;
/** Ring redraws only when the fraction moves by at least this much (no per-frame redraw). */
const RING_STEP = 1 / 240;

/**
 * Minimal game HUD: pause, phase action ("I'm ready" / "Go"), timer ring with phase title,
 * status line, hint and the D-pad. Below the board in portrait, beside it in landscape.
 */
export class Hud {
  private readonly panel: Phaser.GameObjects.Graphics;
  private readonly pause: Button;
  private readonly action: Button;
  private readonly dpad: Dpad;
  private readonly ring: Phaser.GameObjects.Graphics;
  private readonly title: Phaser.GameObjects.Text;
  private readonly status: Phaser.GameObjects.Text;
  private readonly hint: Phaser.GameObjects.Text;
  private readonly palette: Palette;
  private statusRect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private hudRect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private ringFraction = -1;
  private ringColor = 0;
  private actionLabel: string | null = null;

  constructor(scene: Phaser.Scene, palette: Palette, callbacks: HudCallbacks) {
    this.palette = palette;
    this.panel = scene.add.graphics();
    this.pause = new Button(scene, { label: 'Pause', onPress: callbacks.onPause, palette });
    this.action = new Button(scene, {
      label: "I'm ready",
      variant: 'primary',
      onPress: callbacks.onAction,
      palette,
    });
    this.ring = scene.add.graphics();
    this.title = addText(scene, '', TYPE.body, palette.text, true);
    this.status = addText(scene, '', TYPE.body, palette.text);
    this.hint = addText(scene, '', TYPE.body, palette.textDim).setLineSpacing(4);
    this.dpad = new Dpad(scene, palette, callbacks.onDirection);
  }

  layout(hud: Rect, orientation: Orientation, settings: Settings): void {
    this.hudRect = hud;
    const showDpad = settings.controlScheme === 'dpad';
    const l = computeHudLayout(hud, orientation, settings.handedness, showDpad);
    this.panel.clear();
    this.panel
      .fillStyle(this.palette.panel, 0.55)
      .fillRoundedRect(hud.x, hud.y, hud.width, hud.height, 16);
    this.pause.setRect(l.pause);
    this.action.setRect(l.action);
    this.dpad.setVisible(l.dpad !== null);
    if (l.dpad !== null) this.dpad.layout(l.dpad, l.dpadCell);
    this.statusRect = l.status;
    this.ringFraction = -1;
    this.placeText();
  }

  /** Shows the action button with `label`, or hides it (null). */
  setAction(label: string | null): void {
    if (label === this.actionLabel) return;
    this.actionLabel = label;
    this.action.setVisible(label !== null);
    if (label !== null) this.action.setLabel(label);
  }

  /** Timer ring: `fraction` of the current phase remaining. */
  setTimer(fraction: number, color: number): void {
    const f = Math.min(1, Math.max(0, fraction));
    const settled = f > 0 || this.ringFraction === 0;
    if (color === this.ringColor && Math.abs(f - this.ringFraction) < RING_STEP && settled) return;
    this.ringFraction = f;
    this.ringColor = color;
    this.drawRing();
  }

  setTitle(text: string): void {
    if (this.title.text === text) return;
    this.title.setText(text);
    this.placeText();
  }

  setStatus(text: string): void {
    if (this.status.text === text) return;
    this.status.setText(text);
    this.placeText();
  }

  setHint(text: string): void {
    if (this.hint.text === text) return;
    this.hint.setText(text);
    this.placeText();
  }

  update(now: number): void {
    this.dpad.update(now);
  }

  releaseControls(): void {
    this.dpad.releaseAll();
  }

  /** The HUD rect in world units, so board input can ignore touches on the HUD. */
  contains(x: number, y: number): boolean {
    const r = this.hudRect;
    return x >= r.x && y >= r.y && x <= r.x + r.width && y <= r.y + r.height;
  }

  private ringSize(): number {
    const r = this.statusRect;
    return Math.max(0, Math.min(RING_MAX, r.height, Math.floor(r.width * 0.32)));
  }

  private drawRing(): void {
    const r = this.statusRect;
    const size = this.ringSize();
    const g = this.ring;
    g.clear();
    if (size < 24) return;
    const radius = size / 2 - 3;
    const cx = r.x + size / 2;
    const cy = r.y + size / 2;
    const start = -Math.PI / 2;
    g.lineStyle(4, this.palette.timerTrack, 1).strokeCircle(cx, cy, radius);
    if (this.ringFraction > 0) {
      g.lineStyle(5, this.ringColor, 1);
      g.beginPath();
      g.arc(cx, cy, radius, start, start + Math.PI * 2 * this.ringFraction, false);
      g.strokePath();
    }
  }

  private placeText(): void {
    const r = this.statusRect;
    const ring = this.ringSize();
    const offset = ring >= 24 ? ring + 10 : 0;
    const width = Math.max(40, r.width - offset);
    const x = r.x + offset;
    this.title.setWordWrapWidth(width, true).setPosition(x, r.y);
    this.status.setWordWrapWidth(width, true).setPosition(x, r.y + this.title.height + 2);
    const textBottom = this.status.y + this.status.height;
    const hintTop = Math.max(textBottom, r.y + ring) + 6;
    this.hint.setWordWrapWidth(r.width, true).setPosition(r.x, hintTop);
    // Hide the hint rather than overflow into the D-pad or action button on short HUDs.
    this.hint.setVisible(this.hint.text !== '' && hintTop + this.hint.height <= r.y + r.height);
    this.status.setVisible(textBottom <= r.y + r.height + 2);
    this.drawRing();
  }
}
