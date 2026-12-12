import * as Phaser from 'phaser';
import { PERF, RENDER, SCENES } from '../config/constants';
import { lowerPixelRatioCap, pixelRatio } from './display';
import { DowngradeGate, FrameRing, frameStats, type FrameStats } from './perfStats';

/**
 * Watches frame times during heists (the demanding part). Two jobs:
 *   - Dynamic resolution: sustained low FPS lowers the pixel-ratio cap once (3x -> 2x), which
 *     cuts the pixels drawn by more than half on high-density phones.
 *   - `?perf` in the URL: an overlay with live numbers, and `memoryHeistPerf.report()` in the
 *     console, so FPS under DevTools CPU throttling can be read off and reported.
 * Nothing is allocated per frame.
 */
export class PerfMonitor {
  private readonly game: Phaser.Game;
  private readonly all = new FrameRing(PERF.bufferFrames);
  private readonly window = new FrameRing(240);
  private readonly scratch = new Float64Array(PERF.bufferFrames);
  private readonly gate = new DowngradeGate(RENDER.downgradeFps, RENDER.downgradeWindows);
  private readonly overlay: HTMLDivElement | null;
  private windowMs = 0;
  private hitch = false;
  private downgraded = false;
  private last: FrameStats = frameStats([], 0);

  constructor(game: Phaser.Game, showOverlay: boolean) {
    this.game = game;
    this.overlay = showOverlay ? this.makeOverlay() : null;
    game.events.on(Phaser.Core.Events.POST_STEP, this.onStep);
    if (showOverlay) {
      Object.assign(window, { memoryHeistPerf: { report: (): FrameStats => this.report() } });
    }
  }

  /** Stats over the last PERF.bufferFrames frames of gameplay. */
  report(): FrameStats {
    return frameStats(this.all.data, this.all.count, this.scratch);
  }

  private readonly onStep = (_time: number, delta: number): void => {
    const playing = this.game.scene.isActive(SCENES.game) && !this.game.scene.isPaused(SCENES.game);
    if (!playing || document.visibilityState !== 'visible') {
      this.window.clear();
      this.windowMs = 0;
      this.gate.reset();
      return;
    }
    if (delta > PERF.hitchMs) this.hitch = true;
    else {
      this.all.push(delta);
      this.window.push(delta);
    }
    this.windowMs += delta;
    if (this.windowMs < PERF.windowMs) return;

    const stats = frameStats(this.window.data, this.window.count, this.scratch);
    this.last = stats;
    if (!this.hitch && !this.downgraded && this.gate.observe(stats.avgFps)) {
      this.downgraded = lowerPixelRatioCap(RENDER.fallbackPixelRatio);
      if (this.downgraded)
        console.info(
          `[perf] Sustained ${stats.avgFps.toFixed(1)} FPS: render resolution lowered to ${RENDER.fallbackPixelRatio}x`,
        );
    }
    this.hitch = false;
    this.window.clear();
    this.windowMs = 0;
    this.render();
  };

  private makeOverlay(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'perf-overlay';
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
    return el;
  }

  private render(): void {
    if (this.overlay === null) return;
    const s = this.last;
    const all = this.report();
    this.overlay.textContent =
      `${s.avgFps.toFixed(1)} FPS · p95 ${s.p95Ms.toFixed(1)} ms · worst ${s.worstMs.toFixed(0)} ms\n` +
      `last ${all.frames} frames: ${all.avgFps.toFixed(1)} FPS, ${(all.slowShare * 100).toFixed(1)}% slow · ${pixelRatio()}x`;
  }
}
