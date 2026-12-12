import * as Phaser from 'phaser';
import { FONT_FAMILY, TYPE, UI } from '../config/constants';
import { audio } from '../audio/AudioEngine';
import { DEFAULT_PALETTE, cssColor, type Palette } from '../config/palette';
import { appBus } from '../logic/events';
import { textResolution } from './display';
import { type Rect } from './layout';

export type ButtonVariant = 'primary' | 'secondary';

export interface ButtonOptions {
  readonly label: string;
  readonly onPress: (button: Button) => void;
  readonly variant?: ButtonVariant;
  readonly palette?: Palette;
  /** Optional icon drawn on the left (e.g. a profile avatar), radius in px. */
  readonly icon?: (g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number) => void;
}

/**
 * Procedurally drawn rounded button. Works with mouse, touch and keyboard (see attachMenuNav).
 * Activates on pointer *up* over the button, so a drag that leaves the button cancels it.
 */
export class Button extends Phaser.GameObjects.Container {
  private readonly bg: Phaser.GameObjects.Graphics;
  private readonly label: Phaser.GameObjects.Text;
  private readonly palette: Palette;
  private readonly variant: ButtonVariant;
  private readonly onPress: (button: Button) => void;
  private readonly icon: ButtonOptions['icon'];
  private readonly iconLayer: Phaser.GameObjects.Graphics | null;
  private boxWidth: number = UI.buttonMaxWidth;
  private boxHeight: number = UI.buttonHeight;
  private hovered = false;
  private pressed = false;
  private focused = false;

  constructor(scene: Phaser.Scene, options: ButtonOptions) {
    super(scene, 0, 0);
    this.palette = options.palette ?? DEFAULT_PALETTE;
    this.variant = options.variant ?? 'secondary';
    this.onPress = options.onPress;
    this.icon = options.icon;
    this.iconLayer = options.icon === undefined ? null : new Phaser.GameObjects.Graphics(scene);

    this.bg = new Phaser.GameObjects.Graphics(scene);
    this.label = new Phaser.GameObjects.Text(scene, 0, 0, options.label, {
      fontFamily: FONT_FAMILY,
      fontSize: `${TYPE.button}px`,
      fontStyle: 'bold',
      color: cssColor(this.variant === 'primary' ? this.palette.textOnAccent : this.palette.text),
    });
    this.label.setOrigin(0.5).setResolution(textResolution());
    this.add(
      this.iconLayer === null ? [this.bg, this.label] : [this.bg, this.iconLayer, this.label],
    );

    this.setSize(this.boxWidth, this.boxHeight);
    this.setInteractive({
      hitArea: new Phaser.Geom.Rectangle(0, 0, this.boxWidth, this.boxHeight),
      hitAreaCallback: (area: Phaser.Geom.Rectangle, x: number, y: number) => area.contains(x, y),
      useHandCursor: true,
    });
    this.on('pointerover', () => {
      this.hovered = true;
      this.redraw();
    });
    this.on('pointerout', () => {
      this.hovered = false;
      this.pressed = false;
      this.redraw();
    });
    this.on('pointerdown', () => {
      this.pressed = true;
      this.redraw();
    });
    this.on('pointerup', () => {
      if (!this.pressed) return;
      this.pressed = false;
      this.redraw();
      this.activate();
    });

    scene.add.existing(this);
    this.redraw();
  }

  /** Positions and sizes the button (top-left rect, like the layout functions return). */
  setRect(rect: Rect): this {
    this.boxWidth = rect.width;
    this.boxHeight = rect.height;
    this.setPosition(rect.x + rect.width / 2, rect.y + rect.height / 2);
    this.setSize(rect.width, rect.height);
    const area: unknown = this.input?.hitArea;
    if (area instanceof Phaser.Geom.Rectangle) area.setTo(0, 0, rect.width, rect.height);

    // Shrink the label only if it would not fit, never below body size.
    this.label.setFontSize(TYPE.button);
    const iconSpace = this.iconLayer === null ? 0 : rect.height * 0.8;
    this.label.setX(iconSpace / 2);
    if (this.iconLayer !== null && this.icon !== undefined) {
      this.iconLayer.clear();
      this.icon(this.iconLayer, -rect.width / 2 + rect.height * 0.5, 0, rect.height * 0.28);
    }
    const room = rect.width - 24 - iconSpace;
    if (this.label.width > room) {
      const scaled = Math.floor((TYPE.button * room) / this.label.width);
      this.label.setFontSize(Math.max(TYPE.body, scaled));
    }
    this.redraw();
    return this;
  }

  /** Changes the label and re-fits it to the current size. */
  setLabel(text: string): this {
    this.label.setText(text);
    return this.setRect({
      x: this.x - this.boxWidth / 2,
      y: this.y - this.boxHeight / 2,
      width: this.boxWidth,
      height: this.boxHeight,
    });
  }

  setFocused(focused: boolean): void {
    if (this.focused === focused) return;
    this.focused = focused;
    this.redraw();
  }

  activate(): void {
    audio.play('ui');
    this.onPress(this);
  }

  get text(): string {
    return this.label.text;
  }

  private redraw(): void {
    const p = this.palette;
    const w = this.boxWidth;
    const h = this.boxHeight;
    const r = Math.min(UI.buttonRadius, h / 2);
    const primary = this.variant === 'primary';
    const lit = this.hovered || this.focused;

    let fill: number;
    if (primary) fill = lit ? p.amberSoft : p.amber;
    else fill = lit ? p.panelHover : p.panel;

    this.bg.clear();
    if (this.focused) {
      // Focus is shown by a ring (shape), not by colour alone.
      const pad = UI.focusRingWidth + 2;
      this.bg.lineStyle(UI.focusRingWidth, p.focus, 1);
      this.bg.strokeRoundedRect(-w / 2 - pad, -h / 2 - pad, w + pad * 2, h + pad * 2, r + pad);
    }
    this.bg.fillStyle(fill, primary ? 1 : 0.92);
    this.bg.fillRoundedRect(-w / 2, -h / 2, w, h, r);
    this.bg.lineStyle(1.5, primary ? p.amberSoft : p.panelEdge, 0.85);
    this.bg.strokeRoundedRect(-w / 2, -h / 2, w, h, r);
    this.setScale(this.pressed ? 0.97 : 1);
  }
}

const NEXT_KEYS = new Set(['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD']);
const PREV_KEYS = new Set(['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA']);
const ACTIVATE_KEYS = new Set(['Enter', 'NumpadEnter', 'Space']);

/**
 * Keyboard navigation for a list of buttons: arrows/WASD/Tab move focus, Enter/Space activate,
 * Escape calls `onEscape`. Listeners are removed when the scene shuts down.
 */
export function attachMenuNav(
  scene: Phaser.Scene,
  buttons: readonly Button[],
  onEscape?: () => void,
): void {
  const keyboard = scene.input.keyboard;
  if (keyboard === null) return;
  const count = buttons.length;
  let index = -1;

  const focus = (next: number): void => {
    if (count === 0) return;
    index = ((next % count) + count) % count;
    buttons.forEach((button, i) => {
      button.setFocused(i === index);
    });
    const focused = buttons[index];
    if (focused !== undefined)
      appBus.emit('a11y:announce', { message: `${focused.text}, button ${index + 1} of ${count}` });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Escape') {
      onEscape?.();
      return;
    }
    if (event.code === 'Tab') {
      event.preventDefault();
      focus(index < 0 && event.shiftKey ? count - 1 : index + (event.shiftKey ? -1 : 1));
      return;
    }
    if (NEXT_KEYS.has(event.code)) {
      focus(index + 1);
      return;
    }
    if (PREV_KEYS.has(event.code)) {
      focus(index < 0 ? count - 1 : index - 1);
      return;
    }
    if (ACTIVATE_KEYS.has(event.code) && !event.repeat) {
      const button = buttons[index];
      if (button !== undefined) {
        event.preventDefault();
        button.activate();
      }
    }
  };

  keyboard.on('keydown', onKeyDown);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    keyboard.off('keydown', onKeyDown);
  });
}
