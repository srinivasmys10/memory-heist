import * as Phaser from 'phaser';
import { MOTION, SCENES, TYPE, type SceneKey } from '../config/constants';
import { DEFAULT_PALETTE, paletteFor, rgbChannels, type Palette } from '../config/palette';
import { getSettings } from '../storage/store';
import { Button, attachMenuNav, type ButtonVariant } from '../ui/Button';
import { addText, pixelRatio, refreshTextResolution, viewSize } from '../ui/display';
import {
  ZERO_INSETS,
  computeStubLayout,
  motionReduced,
  readSafeAreaInsets,
  stubSafeRect,
  type Insets,
} from '../ui/layout';

/**
 * Shared scene plumbing: build once, lay out on create and on every resize, read safe-area
 * insets, eased fades between scenes (skipped under reduced motion). The main camera zooms by the
 * device pixel ratio (see ui/display.ts), so `layout()` always receives CSS pixels.
 */
export abstract class BaseScene extends Phaser.Scene {
  protected insets: Insets = ZERO_INSETS;
  /** Chosen from Settings (colour-blind, high contrast) each time the scene starts. */
  protected palette: Palette = DEFAULT_PALETTE;
  protected fadeOnEnter = true;
  private leaving = false;
  private renderedRatio = 1;

  private readonly handleResize = (): void => {
    this.applyView();
  };

  /** Phaser lifecycle hook. Scene instances are reused, so all per-run state is reset here. */
  create(data?: object): void {
    this.leaving = false;
    this.palette = paletteFor(getSettings());
    this.renderedRatio = pixelRatio();
    this.insets = readSafeAreaInsets();
    this.build(data ?? {});
    this.applyView();
    this.scale.on(Phaser.Scale.Events.RESIZE, this.handleResize);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off(Phaser.Scale.Events.RESIZE, this.handleResize);
      this.teardown();
    });
    if (this.fadeOnEnter && !this.reducedMotion) {
      const [r, g, b] = rgbChannels(this.palette.ink);
      this.cameras.main.fadeIn(MOTION.sceneFadeMs, r, g, b);
    }
  }

  /** Match the camera to the backing store, then lay out in CSS pixels. */
  private applyView(): void {
    const ratio = pixelRatio();
    if (ratio !== this.renderedRatio) {
      refreshTextResolution(this.children.list, ratio);
      this.renderedRatio = ratio;
    }
    this.cameras.main.setOrigin(0, 0).setZoom(ratio).setSize(this.scale.width, this.scale.height);
    this.insets = readSafeAreaInsets();
    const view = viewSize(this.scale);
    this.layout(view.width, view.height);
  }

  /** Create game objects. Called once per scene start. */
  protected abstract build(data: object): void;

  /** Position everything for the current viewport. Called on start and on every resize. */
  protected abstract layout(width: number, height: number): void;

  /** Remove any listeners registered outside this scene's own systems. */
  protected teardown(): void {
    // Optional hook.
  }

  protected get reducedMotion(): boolean {
    return motionReduced(getSettings().reducedMotion);
  }

  /** Switch scene with a gentle fade (instant under reduced motion). Ignores double taps. */
  protected go(key: SceneKey, data?: object): void {
    if (this.leaving) return;
    this.leaving = true;
    if (this.reducedMotion) {
      this.scene.start(key, data);
      return;
    }
    const [r, g, b] = rgbChannels(this.palette.ink);
    this.cameras.main.fadeOut(MOTION.sceneFadeMs, r, g, b);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      this.scene.start(key, data);
    });
  }

  protected makeText(
    content: string,
    size: number,
    color: number,
    bold = false,
  ): Phaser.GameObjects.Text {
    return addText(this, content, size, color, bold);
  }
}

export interface StubAction {
  readonly label: string;
  /** Receives the pressed button, so toggles can relabel themselves. */
  readonly onPress: (button: Button) => void;
  readonly icon?: (g: Phaser.GameObjects.Graphics, cx: number, cy: number, r: number) => void;
  readonly variant?: ButtonVariant;
}

export interface StubOptions {
  readonly heading: string;
  readonly blurb: string;
  /** '' for finished screens (no placeholder note). */
  readonly milestone: string;
  readonly backLabel?: string;
  readonly backTo?: SceneKey;
}

/**
 * Placeholder screen used by scenes whose real content lands in later milestones. Real layout,
 * real buttons, real navigation, so the flow can be clicked through end to end from M1.
 */
export abstract class StubScene extends BaseScene {
  private readonly options: StubOptions;
  private backdrop!: Phaser.GameObjects.Graphics;
  private headingText!: Phaser.GameObjects.Text;
  private blurbText!: Phaser.GameObjects.Text;
  private milestoneText!: Phaser.GameObjects.Text;
  private buttons: Button[] = [];
  private lastWidth = 0;
  private lastHeight = 0;
  private lastData: object = {};

  protected constructor(key: SceneKey, options: StubOptions) {
    super(key);
    this.options = options;
  }

  /** Heading/blurb can depend on scene data (defaults: the constructor options). */
  protected headingFor(_data: object): string {
    return this.options.heading;
  }

  protected blurbFor(_data: object): string {
    return this.options.blurb;
  }

  /** Rebuild this screen with the same data (after a profile change, an import...). */
  protected refresh(): void {
    this.scene.restart(this.lastData);
  }

  /** Replace the blurb after build (e.g. when a picker changes) and re-lay out. */
  protected setBlurb(text: string): void {
    this.blurbText.setText(text);
    this.layout(this.lastWidth, this.lastHeight);
  }

  /** Extra buttons above "Back". */
  protected actions(_data: object): StubAction[] {
    return [];
  }

  protected back(): void {
    this.go(this.options.backTo ?? SCENES.title);
  }

  /** Escape key. Defaults to back(); the Game scene maps it to pause instead. */
  protected onEscape(): void {
    this.back();
  }

  protected drawBackdrop(g: Phaser.GameObjects.Graphics, width: number, height: number): void {
    const p = this.palette;
    g.fillStyle(p.skyBottom, 1).fillRect(0, 0, width, height);
    g.fillGradientStyle(p.skyTop, p.skyTop, p.ink, p.ink, 1).fillRect(0, 0, width, height);
  }

  protected override build(data: object): void {
    this.lastData = data;
    const p = this.palette;
    this.backdrop = this.add.graphics();
    this.headingText = this.makeText(this.headingFor(data), TYPE.heading, p.amber, true).setOrigin(
      0.5,
      0,
    );
    this.blurbText = this.makeText(this.blurbFor(data), TYPE.body, p.text)
      .setOrigin(0.5, 0)
      .setAlign('center')
      .setLineSpacing(6);
    this.milestoneText = this.makeText(
      this.options.milestone === ''
        ? ''
        : `Placeholder screen: full version in ${this.options.milestone}`,
      TYPE.body,
      p.textDim,
    )
      .setOrigin(0.5, 0)
      .setAlign('center');

    const specs: StubAction[] = [
      ...this.actions(data),
      {
        label: this.options.backLabel ?? 'Back',
        onPress: () => {
          this.back();
        },
      },
    ];
    this.buttons = specs.map(
      (spec) =>
        new Button(this, {
          label: spec.label,
          onPress: spec.onPress,
          variant: spec.variant ?? 'secondary',
          palette: p,
          ...(spec.icon === undefined ? {} : { icon: spec.icon }),
        }),
    );
    attachMenuNav(this, this.buttons, () => {
      this.onEscape();
    });
  }

  protected override layout(width: number, height: number): void {
    this.lastWidth = width;
    this.lastHeight = height;
    this.backdrop.clear();
    this.drawBackdrop(this.backdrop, width, height);

    const safe = stubSafeRect(width, height, this.insets);
    const textWidth = Math.min(safe.width, 600);
    const cx = safe.x + safe.width / 2;
    this.headingText.setWordWrapWidth(textWidth, true).setPosition(cx, safe.y + 8);
    this.blurbText
      .setWordWrapWidth(textWidth, true)
      .setPosition(cx, this.headingText.y + this.headingText.height + 12);
    this.milestoneText
      .setWordWrapWidth(textWidth, true)
      .setPosition(cx, this.blurbText.y + this.blurbText.height + 12);
    const textBottom =
      this.milestoneText.text === ''
        ? this.blurbText.y + this.blurbText.height
        : this.milestoneText.y + this.milestoneText.height;
    const l = computeStubLayout(
      width,
      height,
      this.insets,
      textBottom - safe.y,
      this.buttons.length,
    );
    this.buttons.forEach((button, i) => {
      const r = l.buttons[i];
      if (r !== undefined) button.setRect(r);
    });
  }
}
