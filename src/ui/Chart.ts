import type * as Phaser from 'phaser';
import { TYPE } from '../config/constants';
import type { Palette } from '../config/palette';
import { addText } from './display';
import type { Rect } from './layout';

export interface ChartSeries {
  readonly title: string;
  /** One value per slot; null = no data (the line breaks there). */
  readonly values: readonly (number | null)[];
  /** Labels under the first, middle and last slot. */
  readonly xLabels: readonly [string, string, string];
  readonly yMin: number;
  readonly yMax: number;
  /** Gridlines and labels (bottom to top). */
  readonly yTicks: readonly number[];
  readonly format: (value: number) => string;
  readonly color: number;
  /** Markers differ by shape and the line by pattern, so series never rely on colour alone. */
  readonly marker: 'circle' | 'square';
  readonly dashed: boolean;
  readonly empty: string;
}

const Y_AXIS = 48;
const X_AXIS = 24;
const PAD = 8;
const MAX_TICKS = 4;

/**
 * A small line chart drawn with Phaser Graphics. Text objects are created once; drawing happens
 * only on setSeries / layout (never per frame).
 */
export class LineChart {
  private readonly palette: Palette;
  private readonly frame: Phaser.GameObjects.Graphics;
  private readonly plot: Phaser.GameObjects.Graphics;
  private readonly title: Phaser.GameObjects.Text;
  private readonly yLabels: Phaser.GameObjects.Text[];
  private readonly xLabels: Phaser.GameObjects.Text[];
  private readonly emptyText: Phaser.GameObjects.Text;
  private series: ChartSeries | null = null;
  private rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private visible = true;

  constructor(scene: Phaser.Scene, palette: Palette) {
    this.palette = palette;
    this.frame = scene.add.graphics();
    this.plot = scene.add.graphics();
    this.title = addText(scene, '', TYPE.body, palette.text, true);
    this.yLabels = Array.from({ length: MAX_TICKS }, () =>
      addText(scene, '', TYPE.body, palette.textDim).setOrigin(1, 0.5),
    );
    this.xLabels = Array.from({ length: 3 }, () =>
      addText(scene, '', TYPE.body, palette.textDim).setOrigin(0.5, 0),
    );
    this.emptyText = addText(scene, '', TYPE.body, palette.textDim)
      .setOrigin(0.5)
      .setAlign('center');
  }

  setSeries(series: ChartSeries): void {
    this.series = series;
    this.draw();
  }

  layout(rect: Rect): void {
    this.rect = rect;
    this.draw();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.draw();
  }

  private draw(): void {
    const s = this.series;
    const r = this.rect;
    const p = this.palette;
    const f = this.frame;
    const g = this.plot;
    f.clear();
    g.clear();
    const all = [this.title, ...this.yLabels, ...this.xLabels, this.emptyText];
    for (const t of all) t.setVisible(false);
    if (s === null || !this.visible || r.width <= 0 || r.height <= 0) return;

    f.fillStyle(p.panel, 0.7).fillRoundedRect(r.x, r.y, r.width, r.height, 12);
    f.lineStyle(1, p.panelEdge, 0.8).strokeRoundedRect(r.x, r.y, r.width, r.height, 12);
    this.title
      .setText(s.title)
      .setWordWrapWidth(r.width - PAD * 2, true)
      .setPosition(r.x + PAD + 4, r.y + PAD)
      .setVisible(true);

    const top = r.y + PAD + this.title.height + 10;
    const plot: Rect = {
      x: r.x + Y_AXIS,
      y: top,
      width: r.width - Y_AXIS - PAD * 2,
      height: r.y + r.height - X_AXIS - PAD - top,
    };
    if (plot.width < 40 || plot.height < 30) return;
    const span = s.yMax - s.yMin || 1;
    const yOf = (v: number): number =>
      plot.y +
      plot.height -
      ((Math.min(s.yMax, Math.max(s.yMin, v)) - s.yMin) / span) * plot.height;

    s.yTicks.slice(0, MAX_TICKS).forEach((tick, i) => {
      const y = yOf(tick);
      f.lineStyle(1, p.panelEdge, 0.6).lineBetween(plot.x, y, plot.x + plot.width, y);
      this.yLabels[i]
        ?.setText(s.format(tick))
        .setPosition(plot.x - 6, y)
        .setVisible(true);
    });

    const n = s.values.length;
    const step = n > 0 ? plot.width / n : plot.width;
    const xOf = (i: number): number => plot.x + (i + 0.5) * step;
    const xIdx = [0, Math.floor((n - 1) / 2), n - 1];
    s.xLabels.forEach((label, i) => {
      const idx = xIdx[i] ?? 0;
      const t = this.xLabels[i];
      if (t === undefined || n === 0 || label === '') return;
      t.setText(label).setVisible(true);
      const half = t.width / 2;
      t.setPosition(
        Math.min(r.x + r.width - PAD - half, Math.max(r.x + PAD + half, xOf(idx))),
        plot.y + plot.height + 4,
      );
    });

    if (!s.values.some((v) => v !== null)) {
      this.emptyText
        .setText(s.empty)
        .setWordWrapWidth(plot.width, true)
        .setPosition(plot.x + plot.width / 2, plot.y + plot.height / 2)
        .setVisible(true);
      return;
    }

    const thick = Math.max(2, Math.min(3, plot.height / 50));
    g.lineStyle(thick, s.color, 1);
    for (let i = 1; i < n; i++) {
      const a = s.values[i - 1];
      const b = s.values[i];
      if (a === null || a === undefined || b === null || b === undefined) continue;
      if (s.dashed) dashed(g, xOf(i - 1), yOf(a), xOf(i), yOf(b), 6, 5);
      else g.lineBetween(xOf(i - 1), yOf(a), xOf(i), yOf(b));
    }
    const m = Math.max(3, Math.min(5, step * 0.3));
    s.values.forEach((v, i) => {
      if (v === null) return;
      const x = xOf(i);
      const y = yOf(v);
      g.fillStyle(s.color, 1);
      if (s.marker === 'circle') g.fillCircle(x, y, m);
      else g.fillRect(x - m, y - m, m * 2, m * 2);
      g.lineStyle(1.5, p.ink, 1);
      if (s.marker === 'circle') g.strokeCircle(x, y, m);
      else g.strokeRect(x - m, y - m, m * 2, m * 2);
    });
  }
}

function dashed(
  g: Phaser.GameObjects.Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  dash: number,
  gap: number,
): void {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len === 0) return;
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  for (let d = 0; d < len; d += dash + gap) {
    const e = Math.min(len, d + dash);
    g.lineBetween(x1 + ux * d, y1 + uy * d, x1 + ux * e, y1 + uy * e);
  }
}
