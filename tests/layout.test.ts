import { describe, expect, it } from 'vitest';
import { GRID, UI } from '../src/config/constants';
import {
  ZERO_INSETS,
  computeGameLayout,
  computeHudLayout,
  computeMenuLayout,
  computeResultLayout,
  computeStatsLayout,
  computeStubLayout,
  type Insets,
  type Rect,
} from '../src/ui/layout';

/** The five target viewports from the spec. */
const VIEWPORTS: readonly (readonly [number, number])[] = [
  [360, 640],
  [390, 844],
  [540, 720],
  [844, 390],
  [768, 1024],
  [1280, 720],
  [1440, 900],
];

/** Typical notched-phone safe areas. */
const NOTCH_PORTRAIT: Insets = { top: 47, right: 0, bottom: 34, left: 0 };
const NOTCH_LANDSCAPE: Insets = { top: 0, right: 47, bottom: 21, left: 47 };

function insetsFor(width: number, height: number): readonly Insets[] {
  return [ZERO_INSETS, width > height ? NOTCH_LANDSCAPE : NOTCH_PORTRAIT];
}

function inside(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

describe('computeGameLayout', () => {
  for (const [width, height] of VIEWPORTS) {
    for (const insets of insetsFor(width, height)) {
      for (const grid of [GRID.minSize, GRID.maxSize]) {
        const notch = insets === ZERO_INSETS ? '' : ' (notch)';
        it(`${width}x${height}${notch}, ${grid}x${grid} grid`, () => {
          const layout = computeGameLayout(width, height, insets, grid);
          expect(layout.orientation).toBe(width > height ? 'landscape' : 'portrait');
          expect(layout.board.width).toBe(layout.board.height);
          expect(layout.board.width).toBe(layout.tileSize * grid);
          expect(inside(layout.board, layout.safe)).toBe(true);
          expect(inside(layout.hud, layout.safe)).toBe(true);
          expect(overlaps(layout.board, layout.hud)).toBe(false);
          // 15x15 on the smallest phone must still give tappable, readable tiles.
          expect(layout.tileSize).toBeGreaterThanOrEqual(20);
          // HUD must hold a 3x3 D-pad of minimum-size touch targets.
          expect(Math.min(layout.hud.width, layout.hud.height)).toBeGreaterThanOrEqual(
            UI.minTouchTarget * 3,
          );
        });
      }
    }
  }

  it('puts the HUD on the left for the left-handed layout in landscape', () => {
    const right = computeGameLayout(844, 390, ZERO_INSETS, 9, 'end');
    const left = computeGameLayout(844, 390, ZERO_INSETS, 9, 'start');
    expect(right.hud.x).toBeGreaterThan(right.board.x);
    expect(left.hud.x).toBeLessThan(left.board.x);
    expect(overlaps(left.board, left.hud)).toBe(false);
  });
});

for (const COUNT of [7, 8, 9])
  describe(`computeMenuLayout (title screen, ${COUNT} buttons)`, () => {
    for (const [width, height] of VIEWPORTS) {
      for (const insets of insetsFor(width, height)) {
        const notch = insets === ZERO_INSETS ? '' : ' (notch)';
        it(`${width}x${height}${notch}`, () => {
          const menu = computeMenuLayout(width, height, insets, COUNT);
          expect(menu.buttons).toHaveLength(COUNT);
          expect(inside(menu.title, menu.safe)).toBe(true);
          menu.buttons.forEach((button, i) => {
            expect(button.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
            expect(button.width).toBeGreaterThanOrEqual(120);
            expect(inside(button, menu.safe)).toBe(true);
            expect(overlaps(button, menu.title)).toBe(false);
            menu.buttons.forEach((other, j) => {
              if (i !== j) expect(overlaps(button, other)).toBe(false);
            });
          });
        });
      }
    }

    it('uses the split layout on short landscape phones and stacks on desktop', () => {
      expect(computeMenuLayout(844, 390, ZERO_INSETS, COUNT).mode).toBe('split');
      expect(computeMenuLayout(1440, 900, ZERO_INSETS, COUNT).mode).toBe('stacked');
      expect(computeMenuLayout(390, 844, ZERO_INSETS, COUNT).mode).toBe('stacked');
    });
  });

describe('computeHudLayout (D-pad, pause, action, status inside the game HUD)', () => {
  for (const [width, height] of VIEWPORTS) {
    for (const insets of insetsFor(width, height)) {
      for (const handedness of ['right', 'left'] as const) {
        for (const showDpad of [true, false]) {
          const notch = insets === ZERO_INSETS ? '' : ' (notch)';
          const label = `${width}x${height}${notch}, ${handedness}, ${showDpad ? 'D-pad' : 'swipe'}`;
          it(label, () => {
            const game = computeGameLayout(
              width,
              height,
              insets,
              GRID.maxSize,
              handedness === 'left' ? 'start' : 'end',
            );
            const hud = computeHudLayout(game.hud, game.orientation, handedness, showDpad);
            const parts: Rect[] = [hud.pause, hud.action, hud.status];
            expect(hud.pause.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
            expect(hud.action.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
            expect(hud.action.width).toBeGreaterThanOrEqual(96);
            expect(hud.pause.width).toBeGreaterThanOrEqual(96);
            expect(hud.status.height).toBeGreaterThanOrEqual(40);
            expect(hud.status.width).toBeGreaterThanOrEqual(120);
            if (showDpad) {
              expect(hud.dpad).not.toBeNull();
              if (hud.dpad === null) return;
              expect(hud.dpadCell).toBeGreaterThanOrEqual(UI.minTouchTarget);
              expect(hud.dpad.width).toBe(hud.dpadCell * 3);
              parts.push(hud.dpad);
            } else {
              expect(hud.dpad).toBeNull();
            }
            for (const part of parts) expect(inside(part, game.hud)).toBe(true);
            parts.forEach((a, i) => {
              parts.forEach((b, j) => {
                if (i !== j) expect(overlaps(a, b)).toBe(false);
              });
            });
          });
        }
      }
    }
  }

  it('mirrors the D-pad for left-handed play in portrait', () => {
    const game = computeGameLayout(390, 844, ZERO_INSETS, 11);
    const right = computeHudLayout(game.hud, game.orientation, 'right', true);
    const left = computeHudLayout(game.hud, game.orientation, 'left', true);
    expect(right.dpad?.x ?? 0).toBeGreaterThan(right.pause.x);
    expect(left.dpad?.x ?? 0).toBeLessThan(left.pause.x);
  });
});

describe('computeResultLayout (summary, reveal panel, 5 buttons)', () => {
  for (const [width, height] of VIEWPORTS) {
    for (const insets of insetsFor(width, height)) {
      const notch = insets === ZERO_INSETS ? '' : ' (notch)';
      it(`${width}x${height}${notch}`, () => {
        const probe = computeResultLayout(width, height, insets, 0, 5, true);
        // Heading + star row + ~4 summary lines at 16 px; more lines when wrapped narrow.
        const textHeight = probe.text.width < 400 ? 200 : 160;
        const l = computeResultLayout(width, height, insets, textHeight, 5, true);
        expect(l.text.width).toBe(probe.text.width);
        expect(l.panel).not.toBeNull();
        expect(l.board).not.toBeNull();
        if (l.panel === null || l.board === null) return;
        expect(l.board.width).toBe(l.board.height);
        expect(l.board.width).toBeGreaterThanOrEqual(150);
        expect(inside(l.board, l.panel)).toBe(true);
        expect(l.buttons).toHaveLength(5);
        for (const b of l.buttons) {
          expect(b.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
          expect(b.width).toBeGreaterThanOrEqual(104);
        }
        const parts: Rect[] = [l.text, l.panel, ...l.buttons];
        for (const part of parts) expect(inside(part, l.safe)).toBe(true);
        parts.forEach((a, i) => {
          parts.forEach((b, j) => {
            if (i !== j) expect(overlaps(a, b)).toBe(false);
          });
        });
      });
    }
  }

  it('without a run, stacks text above a single button', () => {
    const l = computeResultLayout(390, 844, ZERO_INSETS, 120, 1, false);
    expect(l.panel).toBeNull();
    expect(l.board).toBeNull();
    expect(l.buttons[0]?.y ?? 0).toBeGreaterThan(l.text.y + l.text.height);
  });
});

describe('computeStubLayout (menu screens: settings, profiles, briefing)', () => {
  for (const [width, height] of VIEWPORTS) {
    for (const insets of insetsFor(width, height)) {
      const notch = insets === ZERO_INSETS ? '' : ' (notch)';
      it(`${width}x${height}${notch}, 1-7 buttons`, () => {
        // Heading + a few wrapped lines of text (more lines on narrow screens).
        const textHeight = width < 500 ? 180 : 130;
        for (let count = 1; count <= 7; count++) {
          const l = computeStubLayout(width, height, insets, textHeight, count);
          expect(l.buttons).toHaveLength(count);
          const textBottom = l.safe.y + textHeight;
          l.buttons.forEach((b, i) => {
            expect(b.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
            expect(b.width).toBeGreaterThanOrEqual(120);
            expect(inside(b, l.safe)).toBe(true);
            expect(b.y).toBeGreaterThanOrEqual(textBottom);
            l.buttons.forEach((o, j) => {
              if (i !== j) expect(overlaps(b, o)).toBe(false);
            });
          });
        }
      });
    }
  }
});

describe('computeStatsLayout (summary, two charts, 3 buttons)', () => {
  for (const [width, height] of VIEWPORTS) {
    for (const insets of insetsFor(width, height)) {
      const notch = insets === ZERO_INSETS ? '' : ' (notch)';
      it(`${width}x${height}${notch}`, () => {
        const textHeight = width < 500 ? 110 : 80;
        const l = computeStatsLayout(width, height, insets, textHeight, 3);
        for (const c of l.charts) {
          expect(c.width).toBeGreaterThanOrEqual(150);
          expect(c.height).toBeGreaterThanOrEqual(110);
          expect(inside(c, l.panel)).toBe(true);
        }
        expect(overlaps(l.charts[0], l.charts[1])).toBe(false);
        const parts: Rect[] = [l.text, l.panel, ...l.buttons];
        for (const b of l.buttons) expect(b.height).toBeGreaterThanOrEqual(UI.minTouchTarget);
        for (const part of parts) expect(inside(part, l.safe)).toBe(true);
        parts.forEach((a, i) => {
          parts.forEach((b, j) => {
            if (i !== j) expect(overlaps(a, b)).toBe(false);
          });
        });
      });
    }
  }
});
