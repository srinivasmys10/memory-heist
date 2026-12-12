/**
 * Full device-pixel rendering.
 *
 * Phaser 3.90 has no `resolution` option and Scale mode RESIZE ignores zoom, so the game runs in
 * Scale mode NONE and sizes itself to the viewport:
 *   - canvas backing store = CSS size x pixel ratio (sharp on 2x/3x screens),
 *   - scale zoom = 1 / ratio, so the canvas occupies exactly the CSS size on screen,
 *   - every scene camera zooms by the ratio (origin 0,0), so world units stay CSS pixels.
 * Layout maths, 56 px touch targets and font sizes therefore all stay in CSS pixels.
 */
import * as Phaser from 'phaser';
import { FONT_FAMILY, RENDER } from '../config/constants';
import { cssColor } from '../config/palette';
import { backingSize, capPixelRatio, type ViewSize } from './layout';

let ratio = 1;
let ratioCap: number = RENDER.maxPixelRatio;
let reapply: (() => void) | null = null;

function targetPixelRatio(): number {
  return typeof window === 'undefined' ? 1 : capPixelRatio(window.devicePixelRatio, ratioCap);
}

/** Lowers the pixel-ratio cap (dynamic resolution) and re-renders at the new size. */
export function lowerPixelRatioCap(cap: number): boolean {
  if (cap >= ratioCap || ratio <= cap) return false;
  ratioCap = Math.max(1, cap);
  reapply?.();
  return true;
}

/** Current render pixel ratio (= scene camera zoom). */
export function pixelRatio(): number {
  return ratio;
}

/** Text resolution matching the render ratio, so text maps 1:1 to device pixels. */
export function textResolution(): number {
  return ratio;
}

/** Viewport in CSS px (= world units), derived from the canvas backing size. */
export function viewSize(scale: Phaser.Scale.ScaleManager): ViewSize {
  return { width: scale.width / ratio, height: scale.height / ratio };
}

/** Scale config for game creation. Sets the initial ratio. */
export function initialScaleSize(): ViewSize & { readonly zoom: number } {
  ratio = targetPixelRatio();
  const size = backingSize(window.innerWidth, window.innerHeight, ratio);
  return { ...size, zoom: 1 / ratio };
}

/**
 * Keeps the backing store matched to the container size and the device pixel ratio: window
 * resize, rotation, browser zoom and dragging the window to a monitor with a different DPR.
 */
export function trackDeviceResolution(game: Phaser.Game, parent: HTMLElement): void {
  const apply = (): void => {
    const rect = parent.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const next = targetPixelRatio();
    const size = backingSize(rect.width, rect.height, next);
    const scale = game.scale;
    if (next === ratio && size.width === scale.width && size.height === scale.height) return;
    ratio = next;
    if (scale.zoom !== 1 / next) scale.setZoom(1 / next);
    scale.resize(size.width, size.height);
    // Phaser only rewrites the CSS size when it differs from the backing size; set it always.
    game.canvas.style.width = `${size.width / next}px`;
    game.canvas.style.height = `${size.height / next}px`;
  };

  let ratioQuery: MediaQueryList | undefined;
  const onRatioChange = (): void => {
    apply();
    watchRatio();
  };
  const watchRatio = (): void => {
    ratioQuery?.removeEventListener('change', onRatioChange);
    ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    ratioQuery.addEventListener('change', onRatioChange);
  };

  reapply = apply;
  game.events.once(Phaser.Core.Events.READY, () => {
    apply();
    watchRatio();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(apply).observe(parent);
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
  });
}

/** Text at the current render resolution, in the game's font stack. */
export function addText(
  scene: Phaser.Scene,
  content: string,
  size: number,
  color: number,
  bold = false,
): Phaser.GameObjects.Text {
  return scene.add
    .text(0, 0, content, {
      fontFamily: FONT_FAMILY,
      fontSize: `${size}px`,
      fontStyle: bold ? 'bold' : 'normal',
      color: cssColor(color),
    })
    .setResolution(textResolution());
}

/** Re-render Text objects (including inside containers) after the pixel ratio changes. */
export function refreshTextResolution(
  objects: readonly Phaser.GameObjects.GameObject[],
  resolution: number,
): void {
  for (const object of objects) {
    if (object instanceof Phaser.GameObjects.Text) object.setResolution(resolution);
    else if (object instanceof Phaser.GameObjects.Container) {
      refreshTextResolution(object.list, resolution);
    }
  }
}
