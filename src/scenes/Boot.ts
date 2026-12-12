import * as Phaser from 'phaser';
import { SCENES, TEXTURES } from '../config/constants';
import { getStore } from '../storage/store';

/** The HTML splash (index.html) shows while the script loads; fade it once the game runs. */
function hideSplash(): void {
  const splash = document.getElementById('splash');
  if (splash === null) return;
  splash.classList.add('splash--hidden');
  window.setTimeout(() => {
    splash.remove();
  }, 600);
}

/** Generates shared procedural textures once, then hands over to the title screen. */
export class BootScene extends Phaser.Scene {
  constructor() {
    super(SCENES.boot);
  }

  create(): void {
    this.makeVignette();
    this.makeEdgeGlow();
    this.makeMote();
    this.makeBeam();
    hideSplash();
    // First launch (or after a data reset): create a profile before anything else.
    const firstRun = getStore().profiles.length === 0;
    this.scene.start(firstRun ? SCENES.profilePicker : SCENES.title, { firstRun });
  }

  /** Soft radial darkening at the screen edges, stretched to the viewport by each scene. */
  private makeVignette(): void {
    if (this.textures.exists(TEXTURES.vignette)) return;
    const size = 512;
    const texture = this.textures.createCanvas(TEXTURES.vignette, size, size);
    if (texture === null) return;
    const ctx = texture.getContext();
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, size * 0.22, half, half, size * 0.72);
    gradient.addColorStop(0, 'rgba(4, 6, 14, 0)');
    gradient.addColorStop(0.65, 'rgba(4, 6, 14, 0.35)');
    gradient.addColorStop(1, 'rgba(4, 6, 14, 0.9)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    texture.refresh();
  }

  /** White edge glow, tinted and faded in for Heat and guard cues (ADD blend). */
  private makeEdgeGlow(): void {
    if (this.textures.exists(TEXTURES.edgeGlow)) return;
    const size = 256;
    const texture = this.textures.createCanvas(TEXTURES.edgeGlow, size, size);
    if (texture === null) return;
    const ctx = texture.getContext();
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, size * 0.3, half, half, size * 0.72);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0.55)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    texture.refresh();
  }

  /** Soft white dot for dust and sparkles (tinted per use). */
  private makeMote(): void {
    if (this.textures.exists(TEXTURES.mote)) return;
    const size = 32;
    const texture = this.textures.createCanvas(TEXTURES.mote, size, size);
    if (texture === null) return;
    const ctx = texture.getContext();
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255, 255, 255, 1)');
    g.addColorStop(0.35, 'rgba(255, 255, 255, 0.55)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    texture.refresh();
  }

  /** Searchlight cone: stacked translucent wedges give soft edges without a blur filter. */
  private makeBeam(): void {
    if (this.textures.exists(TEXTURES.beam)) return;
    const width = 256;
    const height = 1024;
    const texture = this.textures.createCanvas(TEXTURES.beam, width, height);
    if (texture === null) return;
    const ctx = texture.getContext();
    const mid = width / 2;
    for (let i = 0; i < 6; i++) {
      const spread = mid * (1 - i * 0.14);
      const gradient = ctx.createLinearGradient(0, height, 0, 0);
      gradient.addColorStop(0, 'rgba(255, 236, 200, 0.11)');
      gradient.addColorStop(1, 'rgba(255, 236, 200, 0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(mid - 3, height);
      ctx.lineTo(mid - spread, 0);
      ctx.lineTo(mid + spread, 0);
      ctx.lineTo(mid + 3, height);
      ctx.closePath();
      ctx.fill();
    }
    texture.refresh();
  }
}
