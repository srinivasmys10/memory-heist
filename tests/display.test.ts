import { describe, expect, it } from 'vitest';
// Pure pixel maths lives in ui/layout.ts: ui/display.ts imports Phaser, which cannot load in Node.
import { backingSize, capPixelRatio, snapBoard } from '../src/ui/layout';

describe('capPixelRatio', () => {
  it('passes through normal ratios and caps high ones', () => {
    expect(capPixelRatio(1)).toBe(1);
    expect(capPixelRatio(2.625)).toBe(2.625);
    expect(capPixelRatio(4, 3)).toBe(3);
  });

  it('falls back to 1 for invalid or sub-1 values', () => {
    expect(capPixelRatio(0)).toBe(1);
    expect(capPixelRatio(Number.NaN)).toBe(1);
    expect(capPixelRatio(0.5)).toBe(1);
  });
});

describe('backingSize', () => {
  it('scales CSS size to whole device pixels', () => {
    expect(backingSize(390, 844, 3)).toEqual({ width: 1170, height: 2532 });
    expect(backingSize(360, 640, 2.625)).toEqual({ width: 945, height: 1680 });
    expect(backingSize(0, 0, 2)).toEqual({ width: 1, height: 1 });
  });
});

describe('snapBoard', () => {
  const board = { x: 12, y: 59, width: 336, height: 336 };

  for (const ratio of [1, 2, 2.625, 3]) {
    for (const cells of [7, 11, 15]) {
      it(`${cells} cells at ${ratio}x: whole device-pixel tiles, snapped and centred`, () => {
        const m = snapBoard(board, cells, ratio);
        expect(Number.isInteger(m.tilePx)).toBe(true);
        expect(m.tile).toBeCloseTo(m.tilePx / ratio, 9);
        expect(m.size).toBeCloseTo(m.tile * cells, 9);
        expect(m.size).toBeLessThanOrEqual(board.width + 1e-9);
        expect(m.x * ratio).toBeCloseTo(Math.round(m.x * ratio), 6);
        expect(m.y * ratio).toBeCloseTo(Math.round(m.y * ratio), 6);
        expect(Math.abs(m.x + m.size / 2 - (board.x + board.width / 2))).toBeLessThanOrEqual(1);
        // Never loses more than one device pixel per tile.
        expect(board.width * ratio - m.tilePx * cells).toBeLessThan(cells);
      });
    }
  }
});
