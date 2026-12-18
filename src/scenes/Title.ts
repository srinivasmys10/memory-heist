import * as Phaser from 'phaser';
import { MOTION, PARTICLES, SCENES, TEXTURES, TITLE_SKYLINE_SEED, TYPE } from '../config/constants';
import { mulberry32, randInt, type Rng } from '../logic/rng';
import { audio } from '../audio/AudioEngine';
import { getStore } from '../storage/store';
import { Dust } from '../ui/Particles';
import { heistPool } from '../workers/heistPool';
import { Button, attachMenuNav, type ButtonVariant } from '../ui/Button';
import { confirmDialog } from '../ui/Dialog';
import { takePendingLink } from './heistData';

function dailyLabel(): string {
  const store = getStore();
  const streak = store.activeProfile?.daily.streak ?? 0;
  if (store.todayDaily() !== null) return 'Daily Heist · done ✓';
  return streak > 0 ? `Daily Heist · streak ${streak}` : 'Daily Heist';
}
import { clamp, computeMenuLayout } from '../ui/layout';
import { BaseScene } from './BaseScene';

// ---- Procedural skyline, generated once from a fixed seed (normalised 0..1 units) ----

interface LitWindow {
  readonly col: number;
  readonly row: number;
  readonly alpha: number;
  readonly flicker: boolean;
}

interface Building {
  readonly x: number;
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  readonly antenna: boolean;
  readonly windows: readonly LitWindow[];
}

interface Star {
  readonly u: number;
  readonly v: number;
  readonly size: number;
  readonly alpha: number;
}

function makeLayer(
  rng: Rng,
  minWidth: number,
  maxWidth: number,
  minHeight: number,
  maxHeight: number,
  litChance: number,
): Building[] {
  const buildings: Building[] = [];
  let x = -0.02;
  while (x < 1.02) {
    const width = minWidth + rng() * (maxWidth - minWidth);
    const height = minHeight + rng() * (maxHeight - minHeight);
    const cols = randInt(rng, 2, 5);
    const rows = randInt(rng, 5, 12);
    const windows: LitWindow[] = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (rng() < litChance) {
          windows.push({ col, row, alpha: 0.35 + rng() * 0.55, flicker: rng() < 0.22 });
        }
      }
    }
    buildings.push({ x, width, height, cols, rows, antenna: rng() < 0.25, windows });
    x += width + rng() * 0.012;
  }
  return buildings;
}

const SKYLINE = (() => {
  const rng = mulberry32(TITLE_SKYLINE_SEED);
  const stars: Star[] = [];
  for (let i = 0; i < 48; i++) {
    stars.push({ u: rng(), v: rng() * 0.6, size: 0.6 + rng() * 1.1, alpha: 0.15 + rng() * 0.45 });
  }
  return {
    stars,
    far: makeLayer(rng, 0.045, 0.09, 0.22, 0.46, 0.1),
    near: makeLayer(rng, 0.06, 0.13, 0.12, 0.3, 0.16),
  };
})();

interface MenuItem {
  readonly label: string;
  readonly variant: ButtonVariant;
  readonly run: () => void;
}

export class TitleScene extends BaseScene {
  private sky!: Phaser.GameObjects.Graphics;
  private farLayer!: Phaser.GameObjects.Graphics;
  private nearLayer!: Phaser.GameObjects.Graphics;
  private flickerLayer!: Phaser.GameObjects.Graphics;
  private beams: Phaser.GameObjects.Image[] = [];
  private vignette!: Phaser.GameObjects.Image;
  private titleText!: Phaser.GameObjects.Text;
  private tagline!: Phaser.GameObjects.Text;
  private buttons: Button[] = [];
  private dust: Dust | null = null;

  constructor() {
    super(SCENES.title);
  }

  protected override build(): void {
    const p = this.palette;
    // Draw order = depth: sky, far city, searchlights, near city, lit windows, vignette, UI.
    this.sky = this.add.graphics();
    this.farLayer = this.add.graphics();
    this.beams = [this.makeBeam(), this.makeBeam()];
    this.nearLayer = this.add.graphics();
    this.flickerLayer = this.add.graphics();
    this.vignette = this.add.image(0, 0, TEXTURES.vignette).setOrigin(0, 0);

    this.titleText = this.makeText('MEMORY HEIST', TYPE.titleMax, p.amber, true)
      .setOrigin(0.5)
      .setShadow(0, 0, 'rgba(242, 180, 90, 0.55)', 18, false, true);
    this.tagline = this.makeText('Glimpse. Remember. Escape.', TYPE.button, p.textDim).setOrigin(
      0.5,
    );

    const store = getStore();
    const profile = store.activeProfile;
    const run = store.activeRun;
    const tier = store.currentTier;
    const unlocked = store.unlockedTier();
    const items: MenuItem[] = [];
    if (run !== null) {
      items.push({
        label: 'Resume heist',
        variant: 'primary',
        run: () => {
          this.go(SCENES.game, { mode: run.mode, resume: run.snapshot });
        },
      });
    }
    const start =
      (data: object): MenuItem['run'] =>
      () => {
        void this.startHeist(data);
      };
    items.push(
      {
        label: `Continue · Tier ${tier} (up to ${unlocked} unlocked)`,
        variant: run === null ? 'primary' : 'secondary',
        run: start({ mode: 'continue' }),
      },
      { label: 'New Heist', variant: 'secondary', run: start({ mode: 'new' }) },
      { label: dailyLabel(), variant: 'secondary', run: start({ mode: 'daily' }) },
      {
        label: 'Stats',
        variant: 'secondary',
        run: () => {
          this.go(SCENES.stats);
        },
      },
      {
        label: `Profile · ${profile?.name ?? 'none'}`,
        variant: 'secondary',
        run: () => {
          this.go(SCENES.profile);
        },
      },
      {
        label: 'Switch profile',
        variant: 'secondary',
        run: () => {
          this.go(SCENES.profilePicker);
        },
      },
      {
        label: 'Settings',
        variant: 'secondary',
        run: () => {
          this.go(SCENES.settings);
        },
      },
      {
        label: 'How to Play',
        variant: 'secondary',
        run: () => {
          this.go(SCENES.howToPlay);
        },
      },
    );
    this.buttons = items.map(
      (item) =>
        new Button(this, {
          label: item.label,
          variant: item.variant,
          onPress: item.run,
          palette: p,
        }),
    );
    attachMenuNav(this, this.buttons);
    this.startAmbientMotion();
    audio.setAmbient(1);
    // Rebuild an interrupted heist in the background so Resume opens instantly.
    if (run !== null)
      void heistPool()
        .prepare(run.snapshot.seed, run.snapshot.tier)
        .catch(() => undefined);
    this.dust = this.reducedMotion
      ? null
      : new Dust(this, this.palette.amberSoft, PARTICLES.titleMax);
    this.enterButtons();
    // A shared heist link (#seed=..&tier=..) opens straight into its briefing.
    const link = takePendingLink();
    if (link !== null) {
      this.time.delayedCall(0, () => {
        void this.startHeist({ mode: 'new', seed: link.seed, tier: link.tier, linked: true });
      });
    }
  }

  protected override layout(width: number, height: number): void {
    this.drawSky(width, height);
    const skylineHeight = Math.min(height, width * 1.1);
    this.drawCity(
      this.farLayer,
      null,
      SKYLINE.far,
      width,
      height,
      skylineHeight,
      this.palette.buildingFar,
      0.55,
    );
    this.nearLayer.clear();
    this.flickerLayer.clear();
    this.drawCity(
      this.nearLayer,
      this.flickerLayer,
      SKYLINE.near,
      width,
      height,
      skylineHeight,
      this.palette.buildingNear,
      1,
    );

    this.beams.forEach((beam, i) => {
      const anchorX = i === 0 ? 0.24 : 0.7;
      const anchorY = i === 0 ? 0.2 : 0.16;
      beam.setPosition(width * anchorX, height - skylineHeight * anchorY);
      beam.setDisplaySize(height * 0.42, height * 1.15);
    });
    this.vignette.setDisplaySize(width, height);

    this.dust?.setArea({ x: 0, y: height * 0.35, width, height: height * 0.65 });
    const menu = computeMenuLayout(width, height, this.insets, this.buttons.length);
    this.buttons.forEach((button, i) => {
      const rect = menu.buttons[i];
      if (rect !== undefined) button.setRect(rect);
    });

    const t = menu.title;
    const size = clamp(
      Math.floor(Math.min(t.width / 7.6, t.height * 0.42)),
      TYPE.titleMin,
      TYPE.titleMax,
    );
    const centerX = t.x + t.width / 2;
    const titleY = t.y + t.height * 0.42;
    this.titleText.setFontSize(size).setPosition(centerX, titleY);
    this.tagline.setPosition(centerX, titleY + size * 0.5 + 22);
  }

  /** Buttons ease in one after another (instant under reduced motion). */
  private enterButtons(): void {
    if (this.reducedMotion) return;
    this.buttons.forEach((button, i) => {
      button.setAlpha(0);
      this.tweens.add({
        targets: button,
        alpha: 1,
        delay: MOTION.sceneFadeMs * 0.5 + i * MOTION.staggerMs,
        duration: MOTION.enterMs,
        ease: 'Sine.easeOut',
      });
    });
  }

  /** Starting a new heist replaces an interrupted one, so ask first. */
  private async startHeist(data: object): Promise<void> {
    const store = getStore();
    if (store.activeRun !== null) {
      const ok = await confirmDialog(
        'Start a new heist?',
        'You have an interrupted heist saved. Starting a new one discards it.',
        'Start new heist',
        true,
      );
      if (!ok) return;
      store.clearActiveRun();
    }
    this.go(SCENES.briefing, data);
  }

  private makeBeam(): Phaser.GameObjects.Image {
    return this.add
      .image(0, 0, TEXTURES.beam)
      .setOrigin(0.5, 1)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setTint(this.palette.amberSoft)
      .setAlpha(0.6);
  }

  /** Searchlights sweep and some windows breathe. Tweens only: nothing is redrawn per frame. */
  private startAmbientMotion(): void {
    const arc = MOTION.searchlightArcDeg;
    this.beams.forEach((beam, i) => {
      const direction = i === 0 ? -1 : 1;
      beam.setAngle(direction * arc * 0.5);
      if (this.reducedMotion) return;
      this.tweens.add({
        targets: beam,
        angle: { from: -direction * arc, to: direction * arc },
        duration: MOTION.searchlightSweepMs + i * 1300,
        ease: 'Sine.easeInOut',
        yoyo: true,
        repeat: -1,
      });
    });
    if (this.reducedMotion) return;
    this.tweens.add({
      targets: this.flickerLayer,
      alpha: { from: 1, to: 0.3 },
      duration: MOTION.windowFlickerMs,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1,
    });
  }

  private drawSky(width: number, height: number): void {
    const p = this.palette;
    const g = this.sky;
    g.clear();
    g.fillStyle(p.skyBottom, 1).fillRect(0, 0, width, height);
    g.fillGradientStyle(p.skyTop, p.skyTop, p.skyBottom, p.skyBottom, 1).fillRect(
      0,
      0,
      width,
      height,
    );

    const moonRadius = Math.max(16, Math.min(width, height) * 0.045);
    const moonX = width * 0.82;
    const moonY = height * 0.14;
    g.fillStyle(p.moon, 0.05).fillCircle(moonX, moonY, moonRadius * 2.8);
    g.fillStyle(p.moon, 0.09).fillCircle(moonX, moonY, moonRadius * 1.6);
    g.fillStyle(p.moon, 0.85).fillCircle(moonX, moonY, moonRadius);

    for (const star of SKYLINE.stars) {
      g.fillStyle(p.text, star.alpha).fillCircle(star.u * width, star.v * height, star.size);
    }
  }

  private drawCity(
    g: Phaser.GameObjects.Graphics,
    flicker: Phaser.GameObjects.Graphics | null,
    buildings: readonly Building[],
    width: number,
    height: number,
    skylineHeight: number,
    color: number,
    windowAlpha: number,
  ): void {
    if (flicker === null) g.clear();
    const windowColor = this.palette.window;
    for (const b of buildings) {
      const bx = b.x * width;
      const bw = b.width * width;
      const bh = b.height * skylineHeight;
      const by = height - bh;
      g.fillStyle(color, 1).fillRect(bx, by, bw + 1, bh);
      if (b.antenna) g.fillRect(bx + bw * 0.5 - 1, by - bh * 0.12, 2, bh * 0.12);

      const cellW = bw / (b.cols * 2 + 1);
      const cellH = bh / (b.rows * 2 + 1);
      const winH = Math.min(cellH, cellW * 1.4);
      for (const win of b.windows) {
        const target = win.flicker && flicker !== null ? flicker : g;
        target
          .fillStyle(windowColor, win.alpha * windowAlpha)
          .fillRect(bx + cellW * (1 + 2 * win.col), by + cellH * (1 + 2 * win.row), cellW, winH);
      }
    }
  }
}
