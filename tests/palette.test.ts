import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE, contrastRatio, paletteFor, type Palette } from '../src/config/palette';

const VARIANTS: [string, Palette][] = [
  ['default', paletteFor({ highContrast: false, colorBlind: false })],
  ['colour-blind', paletteFor({ highContrast: false, colorBlind: true })],
  ['high contrast', paletteFor({ highContrast: true, colorBlind: false })],
  ['both', paletteFor({ highContrast: true, colorBlind: true })],
];

describe('palettes', () => {
  it('default is the base palette', () => {
    expect(VARIANTS[0]?.[1]).toBe(DEFAULT_PALETTE);
  });

  for (const [name, p] of VARIANTS) {
    it(`${name}: readable text (WCAG AA) and distinct hazard colours`, () => {
      expect(contrastRatio(p.text, p.panel)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(p.textDim, p.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.text, p.ink)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(p.textOnAccent, p.amber)).toBeGreaterThanOrEqual(4.5);
      const keys = [p.loot, p.laser, p.exit, p.guard, p.heat, p.door];
      expect(new Set(keys).size).toBe(keys.length);
      expect(p.timerLow).not.toBe(p.timerExecute);
      expect(p.optimal).not.toBe(p.trail);
    });
  }

  it('high contrast separates floors from walls by at least 3:1', () => {
    for (const p of [VARIANTS[2]?.[1], VARIANTS[3]?.[1]]) {
      if (p === undefined) throw new Error('missing');
      expect(contrastRatio(p.floor, p.wall)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.floorAlt, p.wall)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(p.text, p.panel)).toBe(21);
    }
  });

  it('contrastRatio matches known values', () => {
    expect(contrastRatio(0x000000, 0xffffff)).toBeCloseTo(21, 6);
    expect(contrastRatio(0x777777, 0x777777)).toBe(1);
  });
});
