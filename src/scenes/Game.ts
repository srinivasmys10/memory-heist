import * as Phaser from 'phaser';
import { audio } from '../audio/AudioEngine';
import { CLOCK, FOG, INPUT, MOTION, PARTICLES, SAVE, SCENES, TEXTURES } from '../config/constants';
import { HEIST_RULES, HEIST_OVERRIDES } from '../config/tiers';
import { FogLayer } from '../entities/FogLayer';
import { GuardView } from '../entities/GuardView';
import { HazardView } from '../entities/HazardView';
import { Player } from '../entities/Player';
import { RoomView } from '../entities/RoomView';
import { appBus } from '../logic/events';
import { generateHeist, type Heist } from '../logic/generator';
import { Tile, directionBetween, withTile, type Direction, type Grid } from '../logic/grid';
import { FrameClock, MoveQueue, classifySwipe } from '../logic/input';
import { cycleActive } from '../logic/hazards';
import { cuesEnabled, type ControlScheme } from '../logic/profile';
import { evaluateRun } from '../logic/scoring';
import { Simulation, isSimSnapshot, type Phase, type SimEvent } from '../logic/simulation';
import { getSettings, getStore } from '../storage/store';
import { pixelRatio } from '../ui/display';
import { Hud } from '../ui/Hud';
import { Dust, Sparkle } from '../ui/Particles';
import { heistPool } from '../workers/heistPool';
import {
  computeGameLayout,
  haptic,
  noteTouch,
  prefersTouchUi,
  snapBoard,
  type BoardMetrics,
} from '../ui/layout';
import { BaseScene } from './BaseScene';
import {
  DEFAULT_HEIST_OVERRIDES,
  randomSeed,
  readHeistStart,
  readMode,
  type HeistOverrides,
  type HeistStart,
} from './heistData';

function announce(message: string, urgent = false): void {
  appBus.emit('a11y:announce', { message, urgent });
}

const KEY_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};

function movementHint(touchUi: boolean, scheme: ControlScheme): string {
  if (touchUi) return scheme === 'dpad' ? 'Tap the arrows to move.' : 'Swipe to move one tile.';
  return 'Arrows or WASD, or click a tile next to you.';
}

function seconds(ms: number): string {
  return `${Math.ceil(ms / 1000)}s`;
}

/** Fade in/out at each end of a peek. */
const PEEK_FADE_MS = 120;

interface SwipeState {
  active: boolean;
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  fired: boolean;
}

/**
 * The heist screen. Renders the Simulation and forwards input to it; all rules (phases,
 * timer, bumps, loot, exit, outcome) live in logic/simulation.ts.
 */
export class GameScene extends BaseScene {
  private start: HeistStart = {
    mode: 'new',
    seed: '000000',
    tier: 1,
    overrides: DEFAULT_HEIST_OVERRIDES,
  };
  private sim!: Simulation;
  private grid!: Grid;
  private room!: RoomView;
  private hazardView!: HazardView;
  private guardView!: GuardView;
  private fog!: FogLayer;
  private player!: Player;
  private hud!: Hud;
  private backdrop!: Phaser.GameObjects.Graphics;
  private frame!: Phaser.GameObjects.Graphics;
  private routeLayer!: Phaser.GameObjects.Graphics;
  private highlight!: Phaser.GameObjects.Graphics;
  private vignette!: Phaser.GameObjects.Image;
  private edgeGlow!: Phaser.GameObjects.Image;
  private metrics: BoardMetrics | null = null;
  private hoverIndex = -1;
  private touchUi = false;
  private finished = false;
  private cuesOn = false;
  /** Restored from a save: open paused so the player can get their bearings. */
  private pauseOnStart = false;
  private dust: Dust | null = null;
  private sparkle: Sparkle | null = null;
  private hudKey = '';
  private laserTick = -1;
  private laserLit = false;
  private lastPhase: Phase | null = null;
  private pauseFromRestore = false;
  private readonly clock = new FrameClock(CLOCK.maxFrameMs);
  private readonly queue = new MoveQueue(HEIST_RULES.minMoveIntervalMs);
  private readonly worldPoint = new Phaser.Math.Vector2();
  private readonly swipe: SwipeState = {
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    startTime: 0,
    fired: false,
  };

  constructor() {
    super(SCENES.game);
  }

  protected override build(data: object): void {
    this.start = readHeistStart(data);
    const resume: unknown = 'resume' in data ? data.resume : undefined;
    const restored = isSimSnapshot(resume) ? this.restore(resume) : null;
    this.pauseOnStart = restored !== null;
    if (restored !== null) {
      this.sim = restored;
      const ro = restored.options;
      const overrides: HeistOverrides = {
        noGuards: ro.noGuards === true,
        noPeek: ro.noPeek === true,
        fastTimer: (ro.timerScale ?? 1) !== 1,
      };
      this.start = {
        mode: readMode(data),
        seed: restored.heist.seed,
        tier: restored.heist.tier,
        overrides,
      };
    } else {
      let heist: Heist;
      try {
        // Usually prepared in the background during the briefing (see workers/heistPool.ts).
        heist = heistPool().getSync(this.start.seed, this.start.tier);
      } catch {
        // Practically unreachable (tests generate thousands of heists), but never strand the player.
        appBus.emit('ui:toast', {
          message: 'That heist could not be built, so here is a fresh one.',
        });
        this.start = { ...this.start, seed: randomSeed() };
        heist = generateHeist(this.start.seed, this.start.tier);
      }
      const store = getStore();
      const o = this.start.overrides;
      this.sim = new Simulation(heist, {
        glimpseMultiplier: getSettings().glimpseAssist,
        peekAllowance: Math.min(heist.config.peekCharges, store.peekCharges),
        noGuards: o.noGuards,
        noPeek: o.noPeek,
        timerScale: o.fastTimer ? HEIST_OVERRIDES.fastTimerScale : 1,
      });
    }
    const heist = this.sim.heist;
    this.flashText = '';
    this.flashUntil = 0;
    heistPool().put(heist);
    this.grid = heist.grid;
    this.hudKey = '';
    this.laserTick = -1;
    this.lastPhase = null;
    this.hoverIndex = -1;
    this.finished = false;
    this.swipe.active = false;
    this.queue.reset();
    this.clock.reset();
    this.touchUi = prefersTouchUi();
    this.cuesOn = cuesEnabled(getSettings(), heist.config.cuesDefault);

    const p = this.palette;
    // Depth = creation order: room, hazards and guards under the fog; reveals, hover and the
    // player above it.
    this.backdrop = this.add.graphics();
    this.frame = this.add.graphics();
    this.routeLayer = this.add.graphics();
    this.routeKey = '';
    this.room = new RoomView(this, this.grid, p);
    this.hazardView = new HazardView(this, this.sim.hazards, p);
    this.guardView = new GuardView(this, this.sim.hazards, p);
    this.fog = new FogLayer(this, p);
    this.highlight = this.add.graphics();
    this.player = new Player(this, p);
    this.vignette = this.add
      .image(0, 0, TEXTURES.vignette)
      .setOrigin(0, 0)
      .setAlpha(FOG.vignetteBase);
    this.edgeGlow = this.add
      .image(0, 0, TEXTURES.edgeGlow)
      .setOrigin(0, 0)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(0);
    this.dust = null;
    this.sparkle = null;
    if (!this.reducedMotion) {
      this.dust = new Dust(this, p.amberSoft, PARTICLES.glimpseMax);
      this.sparkle = new Sparkle(this, p.loot);
    }
    this.hud = new Hud(this, p, {
      onPause: this.pauseHeist,
      onAction: this.ready,
      onDirection: this.requestMove,
    });
    audio.setAmbient(1);

    const keyboard = this.input.keyboard;
    if (keyboard !== null) {
      keyboard.addCapture('UP,DOWN,LEFT,RIGHT,SPACE');
      keyboard.on('keydown', this.onKeyDown);
    }
    this.input.on(Phaser.Input.Events.POINTER_DOWN, this.onPointerDown);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, this.onPointerMove);
    this.input.on(Phaser.Input.Events.POINTER_UP, this.onPointerUp);
    this.input.on(Phaser.Input.Events.POINTER_UP_OUTSIDE, this.onPointerUp);
    this.input.on(Phaser.Input.Events.GAME_OUT, this.clearHover);
    this.game.events.on(Phaser.Core.Events.HIDDEN, this.pauseHeist);
    this.events.on(Phaser.Scenes.Events.RESUME, this.onResume);
    // Save the run now, every few seconds, and whenever the page is hidden or closed.
    this.offVisibility = appBus.on('app:visibility', ({ hidden }) => {
      if (hidden) this.saveRun();
    });
    this.time.addEvent({ delay: SAVE.autosaveMs, loop: true, callback: this.saveRun });
    this.saveRun();

    this.syncHud();
  }

  private offVisibility: (() => void) | null = null;

  /** Rebuilds an interrupted heist; null (with a toast) if it can no longer be restored. */
  private restore(snapshot: Parameters<typeof Simulation.restore>[0]): Simulation | null {
    try {
      return Simulation.restore(
        snapshot,
        heistPool().peek(snapshot.seed, snapshot.tier) ?? undefined,
      );
    } catch {
      getStore().clearActiveRun();
      appBus.emit('ui:toast', {
        message: "That heist couldn't be restored, so here is a fresh one. Your progress is safe.",
      });
      return null;
    }
  }

  private readonly saveRun = (): void => {
    if (this.finished) return;
    getStore().saveActiveRun(this.start.mode, this.sim.snapshot());
  };

  protected override layout(width: number, height: number): void {
    const settings = getSettings();
    const cells = this.grid.width;
    const game = computeGameLayout(
      width,
      height,
      this.insets,
      cells,
      settings.handedness === 'left' ? 'start' : 'end',
    );
    const m = snapBoard(game.board, cells, pixelRatio());
    this.metrics = m;

    const p = this.palette;
    this.backdrop.clear();
    this.backdrop.fillStyle(p.ink, 1).fillRect(0, 0, width, height);
    this.backdrop
      .fillGradientStyle(p.skyTop, p.skyTop, p.ink, p.ink, 1)
      .fillRect(0, 0, width, height);
    const glow = Math.max(4, m.tile * 0.25);
    this.frame.clear();
    this.frame
      .fillStyle(p.boardFrame, 0.05)
      .fillRoundedRect(m.x - glow, m.y - glow, m.size + glow * 2, m.size + glow * 2, glow * 1.5);
    this.frame
      .lineStyle(2, p.boardFrame, 0.35)
      .strokeRoundedRect(m.x - 3, m.y - 3, m.size + 6, m.size + 6, 6);

    this.room.layout(m);
    this.dust?.setArea({ x: m.x, y: m.y, width: m.size, height: m.size });
    this.hazardView.layout(m);
    this.guardView.layout(m);
    this.fog.layout(m);
    const pos = this.sim.state.position;
    this.fog.markPlayerTile(pos.x, pos.y);
    this.player.resize(m.tile);
    this.player.snapTo(this.centerX(pos.x), this.centerY(pos.y));
    this.vignette.setDisplaySize(width, height);
    this.edgeGlow.setDisplaySize(width, height);
    this.hud.layout(game.hud, game.orientation, settings);
    this.syncHud();
    this.clearHover();
    this.drawSafeRoute(true);
  }

  private routeKey = '';

  /** Overlay (G1): the safest route (dashed), ✕ at Heat points and the route's ghost for
   * the current tick. Only redrawn when the tick, Heat log or setting changes (P1). */
  private drawSafeRoute(force = false): void {
    const sim = this.sim;
    const m = this.metrics;
    const on = getSettings().showSafeRoute;
    const path = sim.heist.optimal.path;
    const key =
      on && m !== null
        ? `${m.x}|${m.y}|${m.tile}|${sim.state.phase}|${sim.state.tick}|${sim.heatLog.length}|${path.length}`
        : 'off';
    if (!force && key === this.routeKey) return;
    this.routeKey = key;
    const g = this.routeLayer;
    g.clear();
    if (!on || m === null) return;
    const p = this.palette;
    const tile = m.tile;
    const offset = 0.14;
    const px = (col: number, pad: number): number => m.x + (col + 0.5 + pad) * tile;
    const py = (row: number, pad: number): number => m.y + (row + 0.5 + pad) * tile;
    // Dashed safe route, offset slightly so it stays visible under the player's trail.
    const dash = tile * 0.18;
    const gap = tile * 0.14;
    g.lineStyle(Math.max(2, tile * 0.07), p.optimal, 0.95);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (a === undefined || b === undefined) continue;
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) continue; // waits and vent jumps
      const ax = px(a.x, offset);
      const ay = py(a.y, offset);
      const bx = px(b.x, offset);
      const by = py(b.y, offset);
      const len = Math.hypot(bx - ax, by - ay);
      if (len <= 0) continue;
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      for (let d = 0; d < len; d += dash + gap) {
        const e = Math.min(len, d + dash);
        g.lineBetween(ax + ux * d, ay + uy * d, ax + ux * e, ay + uy * e);
      }
    }
    // ✕ at every Heat point.
    const s = tile * 0.2;
    g.lineStyle(Math.max(2, tile * 0.09), p.heat, 1);
    for (const h of sim.heatLog) {
      const qx = px(h.at.x, 0);
      const qy = py(h.at.y, 0);
      g.lineBetween(qx - s, qy - s, qx + s, qy + s);
      g.lineBetween(qx - s, qy + s, qx + s, qy - s);
    }
    // Ghost: where the safe route was on the current tick (execute phase only).
    if (sim.state.phase === 'execute' && path.length > 0) {
      const ghost = path[Math.min(sim.state.tick, path.length - 1)];
      if (ghost !== undefined) {
        g.lineStyle(Math.max(2, tile * 0.07), p.optimal, 1).strokeCircle(
          px(ghost.x, offset),
          py(ghost.y, offset),
          tile * 0.22,
        );
      }
    }
  }

  override update(_time: number, delta: number): void {
    if (this.pauseOnStart) {
      this.pauseOnStart = false;
      this.pauseFromRestore = true;
      this.pauseHeist();
      return;
    }
    const step = this.clock.step(delta);
    if (step > 0) this.sim.advance(this.sim.state.timeMs + step);
    this.hud.update(this.time.now);
    this.flushQueue();
    this.sim.drainEvents(this.onSimEvent);
    this.syncFog();
    this.syncWorld();
    this.syncHud();
    this.drawSafeRoute();
  }

  /** Tick shown by the hazard and guard views: a looping preview during the glimpse. */
  private displayTick(): number {
    const s = this.sim.state;
    if (s.phase === 'glimpse')
      return this.reducedMotion ? 0 : Math.floor(s.timeMs / this.sim.heist.config.tickMs);
    if (s.phase === 'execute' || s.phase === 'ended') return s.tick;
    return 0;
  }

  private syncWorld(): void {
    const s = this.sim.state;
    const tick = this.displayTick();
    if (s.phase !== this.lastPhase) this.onPhaseShown(s.phase);
    const lit = s.phase === 'glimpse' || this.sim.peeking;
    if (tick !== this.laserTick || lit !== this.laserLit) {
      this.laserTick = tick;
      this.laserLit = lit;
      audio.setLaserHum(lit && this.sim.heist.hazards.lasers.some((c) => cycleActive(c, tick)));
    }
    this.hazardView.setState(tick, s.plateMask);
    // Guards: visible while lit and fading, hidden in the dark, back for the lights-up ending.
    this.guardView.setVisible(s.phase !== 'execute');
    this.guardView.setTick(tick);
  }

  /** Soft edge glow (no movement, so it also runs under reduced motion). */
  /** Phase changes: announcements, ambience and the dust in the light. */
  private onPhaseShown(phase: Phase): void {
    this.lastPhase = phase;
    const sim = this.sim;
    switch (phase) {
      case 'glimpse':
        announce(
          `Glimpse. ${Math.round(sim.state.glimpseMs / 1000)} seconds to memorise the room.`,
        );
        return;
      case 'blackout':
        this.dust?.stop();
        audio.setAmbient(0.6);
        announce('Lights out.');
        return;
      case 'planning':
        announce('Plan your route.');
        return;
      case 'execute':
        this.dust?.stop();
        audio.setAmbient(0.6);
        audio.play('ready');
        announce(
          `Go. ${Math.round(sim.remainingMs / 1000)} seconds. ${sim.lootTotal} loot to find.`,
        );
        return;
      case 'ended':
        return;
    }
  }

  private pulse(color: number, strength: number): void {
    this.tweens.killTweensOf(this.edgeGlow);
    this.edgeGlow.setTint(color).setAlpha(0);
    this.tweens.add({
      targets: this.edgeGlow,
      alpha: FOG.vignettePeak * strength,
      duration: FOG.pulseMs / 2,
      ease: 'Sine.easeInOut',
      yoyo: true,
    });
  }

  protected override teardown(): void {
    audio.setLaserHum(false);
    audio.setPaused(false);
    this.offVisibility?.();
    this.offVisibility = null;
    this.game.events.off(Phaser.Core.Events.HIDDEN, this.pauseHeist);
    this.events.off(Phaser.Scenes.Events.RESUME, this.onResume);
  }

  // ------------------------------------------------------------------ simulation -> visuals

  private readonly onSimEvent = (event: SimEvent): void => {
    switch (event.kind) {
      case 'phase':
        this.queue.clear();
        if (event.phase === 'execute') this.clearHover();
        return;
      case 'moved':
        audio.play('step');
        this.player.moveTo(
          this.centerX(event.to.x),
          this.centerY(event.to.y),
          event.dir,
          this.reducedMotion,
        );
        this.fog.markPlayerTile(event.to.x, event.to.y);
        this.clearHover();
        return;
      case 'bump':
        audio.play(event.reason === 'door' ? 'door' : 'bump');
        this.player.bump(event.dir, this.reducedMotion);
        this.fog.reveal(event.at.x, event.at.y, event.reason === 'door' ? 'door' : 'wall');
        if (event.reason === 'door') this.flash('A shut door. It opens on its beat.');
        if (getSettings().haptics) haptic(INPUT.hapticBumpMs);
        return;
      case 'heat':
        if (event.source === 'laser') this.fog.reveal(event.at.x, event.at.y, 'laser');
        this.flash(
          `${event.source === 'laser' ? 'Laser alarm!' : 'Spotted!'} Heat ${event.heat}/${HEIST_RULES.maxHeat}.`,
        );
        this.pulse(this.palette.heat, 1);
        audio.play('heat');
        announce(
          `${event.source === 'laser' ? 'Laser alarm' : 'Spotted'}. Heat ${event.heat} of ${HEIST_RULES.maxHeat}.`,
          true,
        );
        if (getSettings().haptics) haptic(FOG.hapticHeatMs);
        return;
      case 'guard-near':
        if (!this.cuesOn) return;
        this.fog.ripple(this.sim.state.position.x, this.sim.state.position.y, this.reducedMotion);
        this.pulse(this.palette.cue, event.distance <= 1 ? 0.6 : 0.35);
        audio.play('cue');
        return;
      case 'vent': {
        const to = event.to;
        this.time.delayedCall(INPUT.stepTweenMs, () => {
          this.player.snapTo(this.centerX(to.x), this.centerY(to.y));
        });
        this.fog.markPlayerTile(to.x, to.y);
        audio.play('vent');
        this.flash('Through the vent.');
        return;
      }
      case 'plate':
        audio.play('plate');
        this.flash('Click. A door unlocked somewhere.');
        return;
      case 'peek':
        getStore().spendPeek();
        audio.play('peek');
        this.flash(
          event.remaining > 0
            ? `Peek! ${event.remaining} left this heist.`
            : 'Peek! That was the last one.',
        );
        return;
      case 'loot':
        audio.play('loot');
        if (getSettings().haptics) haptic(INPUT.hapticLootMs);
        this.sparkle?.burst(this.centerX(event.at.x), this.centerY(event.at.y));
        this.flash(
          event.remaining === 0 ? 'Got it! Now find the exit.' : `Loot! ${event.remaining} to go.`,
        );
        announce(
          event.remaining === 0
            ? 'All loot collected. Find the exit.'
            : `Loot collected. ${event.remaining} to go.`,
        );
        return;
      case 'exit-locked':
        this.flash('The exit opens once you have all the loot.');
        announce('The exit is locked until you have all the loot.');
        return;
      case 'tick':
        return; // Guards, doors and lasers are drawn from the tick in syncWorld.
      case 'ended':
        if (getSettings().haptics) {
          haptic(event.outcome === 'escaped' ? INPUT.hapticEscapeMs : INPUT.hapticCaughtMs);
        }
        this.finish();
        return;
    }
  };

  private flashText = '';
  private flashUntil = 0;

  /** Temporary hint line (sim-time based, so it pauses with the game). */
  private flash(text: string): void {
    this.flashText = text;
    this.flashUntil = this.sim.state.timeMs + 2500;
  }

  private syncFog(): void {
    if (this.finished) return;
    const s = this.sim.state;
    let dark: number;
    if (s.phase === 'glimpse') dark = 0;
    else if (s.phase === 'blackout')
      dark = Phaser.Math.Easing.Sine.InOut((s.timeMs - s.phaseStartMs) / HEIST_RULES.blackoutMs);
    else if (this.sim.peeking && s.peekEndMs !== null) {
      // Lights up for the peek, with a short fade at each end (instant under reduced motion).
      const fade = this.reducedMotion ? 1 : PEEK_FADE_MS;
      const shown = s.timeMs - (s.peekEndMs - HEIST_RULES.peekMs);
      const left = s.peekEndMs - s.timeMs;
      dark = 1 - Math.min(1, shown / fade, left / fade);
    } else dark = 1;
    this.fog.setDarkness(dark);
  }

  private syncHud(): void {
    const sim = this.sim;
    const s = sim.state;
    const p = this.palette;
    const duration = sim.phaseDurationMs;
    const fraction = duration > 0 ? sim.phaseRemainingMs / duration : 0;
    const low = s.phase === 'execute' && sim.remainingMs <= FOG.lowTimeMs;
    const color = s.phase === 'glimpse' ? p.timerGlimpse : low ? p.timerLow : p.timerExecute;
    this.hud.setTimer(s.phase === 'ended' ? 0 : fraction, color);
    // Text only changes on whole seconds, ticks or counters: rebuild strings only then.
    const peekWait = sim.peekReadyInMs;
    const flashing = s.timeMs < this.flashUntil ? this.flashText : '';
    const key = `${s.phase}|${Math.ceil(sim.phaseRemainingMs / 1000)}|${Math.ceil(sim.remainingMs / 1000)}|${s.tick}|${s.lootCollected}|${s.heat}|${s.bumps}|${peekWait === null ? -1 : Math.ceil(peekWait / 1000)}|${sim.peeksLeft}|${flashing}|${this.touchUi ? 1 : 0}`;
    if (key === this.hudKey) return;
    this.hudKey = key;
    this.hud.setTitle(this.phaseTitle(s.phase));
    // Heat is always shown (G2): it is part of the heist state, not an event.
    const heat = ` · Heat ${s.heat}/${HEIST_RULES.maxHeat}`;
    this.hud.setStatus(`Loot ${s.lootCollected}/${sim.lootTotal}${heat} · Bumps ${s.bumps}`);
    this.hud.setAction(
      s.phase === 'glimpse' ? "I'm ready" : s.phase === 'planning' ? 'Go' : this.peekLabel(),
    );
    this.hud.setHint(this.phaseHint(s.phase));
  }

  private peekLabel(): string | null {
    const wait = this.sim.peekReadyInMs;
    if (wait === null) return null;
    return wait > 0 ? `Peek in ${Math.ceil(wait / 1000)}s` : `Peek · ${this.sim.peeksLeft}`;
  }

  private phaseTitle(phase: Phase): string {
    const sim = this.sim;
    switch (phase) {
      case 'glimpse':
        return `Glimpse · ${seconds(sim.phaseRemainingMs)}`;
      case 'blackout':
        return 'Lights out';
      case 'planning':
        return `Plan · ${seconds(sim.phaseRemainingMs)}`;
      case 'execute':
        return `Time ${seconds(sim.remainingMs)} · Tick ${sim.state.tick}`;
      case 'ended':
        return sim.state.outcome === 'escaped'
          ? 'Escaped!'
          : sim.state.outcome === 'caught'
            ? 'Caught'
            : 'Out of time';
    }
  }

  /** One short sentence about the hazards present (G6): shown while the room is being taught. */
  private hazardHint(): string {
    const h = this.sim.hazards.hazards;
    const parts: string[] = [];
    if (h.guards.length > 0) parts.push('guards patrol on a fixed beat');
    if (h.doors.length > 0) parts.push('doors open and close on a timer');
    if (h.lasers.length > 0) parts.push('lasers cycle on and off');
    if (h.plates.length > 0) parts.push('a pressure plate opens its door for good');
    if (h.vents.length > 0) parts.push('vents link two tiles');
    return parts.length === 0 ? '' : `Watch for: ${parts.join('; ')}.`;
  }

  private phaseHint(phase: Phase): string {
    const tutorial = this.sim.heist.config.tutorial;
    if (phase === 'execute' && this.sim.state.timeMs < this.flashUntil) return this.flashText;
    const hazards = this.hazardHint();
    const withHazards = (text: string): string => (hazards === '' ? text : `${text} ${hazards}`);
    const moving =
      this.sim.heist.hazards.guards.length +
        this.sim.heist.hazards.doors.length +
        this.sim.heist.hazards.lasers.length >
      0;
    switch (phase) {
      case 'glimpse':
        if (moving) {
          return withHazards(
            `Preview · tick ${this.displayTick()}. In the dark everything restarts at tick 0 and keeps this beat. Labels show when each guard reaches the end of its route.`,
          );
        }
        return withHazards(
          tutorial
            ? "Memorise the walls, the loot and the exit. Press I'm ready (Space) when you have it."
            : "Space or I'm ready when you have it.",
        );
      case 'blackout':
        return tutorial ? 'Lights out. Picture your route.' : '';
      case 'planning':
        return withHazards(
          tutorial
            ? 'Plan your route. Moving starts when the timer ends, or press Go.'
            : 'Plan your route.',
        );
      case 'execute':
        if (this.sim.peekReadyInMs !== null)
          return `${movementHint(this.touchUi, getSettings().controlScheme)} Q or Peek shows the room for a moment.`;
        return tutorial
          ? `From memory: grab the loot, then the exit. ${movementHint(this.touchUi, getSettings().controlScheme)}`
          : movementHint(this.touchUi, getSettings().controlScheme);
      case 'ended':
        if (this.sim.state.outcome === 'escaped')
          return this.sim.state.heat === 0 ? 'Clean getaway.' : 'You made it out.';
        return this.sim.state.outcome === 'caught'
          ? "Caught. Here's what you missed."
          : 'Here is the room you were in.';
    }
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.queue.clear();
    this.hud.releaseControls();
    this.clearHover();
    // Lights up: show the room as it really was (collected loot removed).
    let grid = this.grid;
    this.sim.heist.loot.forEach((p, i) => {
      if ((this.sim.state.lootMask & (1 << i)) !== 0) grid = withTile(grid, p.x, p.y, Tile.Floor);
    });
    this.room.setGrid(grid);
    this.fog.clearReveals();
    this.guardView.setVisible(true);
    this.guardView.setRoutesVisible(true);
    const outcome = this.sim.state.outcome;
    audio.setLaserHum(false);
    audio.setAmbient(1);
    audio.play(outcome === 'escaped' ? 'escape' : outcome === 'caught' ? 'caught' : 'timeout');
    if (outcome === 'escaped') {
      const exit = this.sim.heist.exit;
      this.sparkle?.burst(this.centerX(exit.x), this.centerY(exit.y), PARTICLES.burst * 2);
    }
    announce(
      outcome === 'escaped'
        ? 'Escaped!'
        : outcome === 'caught'
          ? 'Caught. The lights come up.'
          : 'Out of time.',
      true,
    );
    // Record the result now (the in-progress save is cleared in the same write). The result
    // screen rebuilds the run from its input log for the replay.
    const replay = this.sim.snapshot();
    const report = evaluateRun(this.sim, this.start.mode, Date.now());
    const applied = getStore().completeRun(report.record, this.sim.state.timeMs);
    const resultData = {
      mode: this.start.mode,
      replay,
      overrides: this.start.overrides,
      newBest: applied?.newBest ?? false,
      previousAccuracy: applied?.previous?.accuracy ?? null,
      dailyScored: applied?.dailyScored ?? false,
      tierFrom: applied?.tier.from ?? this.start.tier,
      tierTo: applied?.tier.to ?? this.start.tier,
      tierReason: applied?.tier.reason ?? 'steady',
      peeksEarned: applied?.peeksEarned ?? 0,
    };
    const darkness = { value: this.fog.currentDarkness };
    this.tweens.add({
      targets: darkness,
      value: 0,
      duration: this.reducedMotion ? 1 : MOTION.fogLiftMs,
      ease: 'Sine.easeOut',
      onUpdate: () => {
        this.fog.setDarkness(darkness.value);
      },
    });
    this.syncHud();
    this.time.delayedCall(MOTION.resultDelayMs, () => {
      this.go(SCENES.result, resultData);
    });
  }

  // ------------------------------------------------------------------ input -> simulation

  /** HUD action button: "I'm ready" / "Go", and Peek during execute. */
  private readonly ready = (): void => {
    if (this.sim.state.phase === 'execute') {
      this.peek();
      return;
    }
    this.sim.apply({ t: this.sim.state.timeMs, kind: 'ready' });
  };

  private peek(): void {
    this.sim.apply({ t: this.sim.state.timeMs, kind: 'peek' });
  }

  private readonly requestMove = (dir: Direction): void => {
    if (this.sim.state.phase !== 'execute') return;
    this.queue.push(dir);
    this.flushQueue();
  };

  private flushQueue(): void {
    const t = this.sim.state.timeMs;
    const dir = this.queue.poll(t);
    if (dir !== null) this.sim.apply({ t, kind: 'move', dir });
  }

  private centerX(col: number): number {
    const m = this.metrics;
    return m === null ? 0 : m.x + (col + 0.5) * m.tile;
  }

  private centerY(row: number): number {
    const m = this.metrics;
    return m === null ? 0 : m.y + (row + 0.5) * m.tile;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Escape' || event.code === 'KeyP') {
      if (!event.repeat) this.pauseHeist();
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat && this.sim.state.phase !== 'execute') this.ready();
      return;
    }
    if (event.code === 'KeyQ') {
      if (!event.repeat) this.peek();
      return;
    }
    const dir = KEY_DIRECTIONS[event.code];
    if (dir === undefined) return;
    event.preventDefault();
    // Held keys auto-repeat; the move queue paces them to minMoveIntervalMs.
    this.requestMove(dir);
  };

  private toWorld(pointer: Phaser.Input.Pointer): Phaser.Math.Vector2 {
    return this.cameras.main.getWorldPoint(pointer.x, pointer.y, this.worldPoint);
  }

  private readonly onPointerDown = (
    pointer: Phaser.Input.Pointer,
    over: Phaser.GameObjects.GameObject[],
  ): void => {
    if (pointer.wasTouch && !this.touchUi) {
      noteTouch();
      this.touchUi = true;
    }
    if (over.length > 0) return; // A button or D-pad key handled it.

    if (pointer.wasTouch) {
      if (getSettings().controlScheme !== 'swipe') return;
      const world = this.toWorld(pointer);
      if (this.hud.contains(world.x, world.y)) return;
      const s = this.swipe;
      s.active = true;
      s.fired = false;
      s.pointerId = pointer.id;
      s.startX = pointer.x;
      s.startY = pointer.y;
      s.startTime = this.time.now;
      return;
    }

    if (!pointer.leftButtonDown()) return;
    const world = this.toWorld(pointer);
    const index = this.room.tileIndexAt(world.x, world.y);
    if (index < 0) return;
    const target = { x: index % this.grid.width, y: Math.floor(index / this.grid.width) };
    const dir = directionBetween(this.sim.state.position, target);
    if (dir !== null) this.requestMove(dir);
  };

  private readonly onPointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (pointer.wasTouch) {
      // Fire as soon as the swipe is clear, rather than waiting for the finger to lift.
      const s = this.swipe;
      if (!s.active || s.fired || s.pointerId !== pointer.id) return;
      const dir = this.classify(pointer);
      if (dir !== null) {
        s.fired = true;
        this.requestMove(dir);
      }
      return;
    }
    this.updateHover(pointer);
  };

  private readonly onPointerUp = (pointer: Phaser.Input.Pointer): void => {
    const s = this.swipe;
    if (!s.active || s.pointerId !== pointer.id) return;
    if (!s.fired) {
      const dir = this.classify(pointer);
      if (dir !== null) this.requestMove(dir);
    }
    s.active = false;
  };

  private classify(pointer: Phaser.Input.Pointer): Direction | null {
    const s = this.swipe;
    const ratio = pixelRatio();
    return classifySwipe(
      (pointer.x - s.startX) / ratio,
      (pointer.y - s.startY) / ratio,
      this.time.now - s.startTime,
      INPUT.swipe,
    );
  }

  /** Mouse hover outlines the adjacent tile a click would step to (never reveals its type). */
  private updateHover(pointer: Phaser.Input.Pointer): void {
    const m = this.metrics;
    if (m === null || this.sim.state.phase !== 'execute') {
      this.clearHover();
      return;
    }
    const world = this.toWorld(pointer);
    let index = this.room.tileIndexAt(world.x, world.y);
    const pos = this.sim.state.position;
    if (index >= 0) {
      const x = index % this.grid.width;
      const y = Math.floor(index / this.grid.width);
      if (Math.abs(x - pos.x) + Math.abs(y - pos.y) !== 1) index = -1;
    }
    if (index === this.hoverIndex) return;
    this.hoverIndex = index;
    this.highlight.clear();
    if (index < 0) return;
    const x = m.x + (index % this.grid.width) * m.tile;
    const y = m.y + Math.floor(index / this.grid.width) * m.tile;
    const inset = Math.max(2, m.tile * 0.06);
    const size = m.tile - inset * 2;
    this.highlight
      .fillStyle(this.palette.focus, 0.12)
      .fillRoundedRect(x + inset, y + inset, size, size, m.tile * 0.16);
    this.highlight
      .lineStyle(2, this.palette.focus, 0.85)
      .strokeRoundedRect(x + inset, y + inset, size, size, m.tile * 0.16);
  }

  private readonly clearHover = (): void => {
    this.hoverIndex = -1;
    this.highlight.clear();
  };

  // ------------------------------------------------------------------ pause

  private readonly pauseHeist = (): void => {
    if (this.finished || this.scene.isPaused() || this.scene.isActive(SCENES.pause)) return;
    this.queue.clear();
    this.hud.releaseControls();
    this.swipe.active = false;
    this.saveRun();
    audio.setPaused(true);
    this.scene.pause();
    this.scene.launch(SCENES.pause, { restart: this.start, restored: this.pauseFromRestore });
    this.pauseFromRestore = false;
  };

  private readonly onResume = (): void => {
    audio.setPaused(false);
    this.queue.clear();
    this.hud.releaseControls();
    this.swipe.active = false;
    this.clock.reset();
  };
}
