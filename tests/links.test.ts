import { describe, expect, it } from 'vitest';
import { MAX_TIER } from '../src/config/tiers';
import { heistLinkHash, heistLinkUrl, parseHeistLink } from '../src/logic/links';

describe('heist links', () => {
  it('parses #seed=..&tier=.. in either order, with or without #', () => {
    expect(parseHeistLink('#seed=abc123&tier=4')).toEqual({ seed: 'abc123', tier: 4 });
    expect(parseHeistLink('tier=12&seed=ZZ9')).toEqual({ seed: 'zz9', tier: 12 });
  });

  it('rejects anything that is not a valid heist', () => {
    for (const bad of [
      '',
      '#',
      '#seed=abc123',
      '#tier=3',
      '#seed=a-b&tier=3',
      '#seed=abc&tier=0',
      `#seed=abc&tier=${MAX_TIER + 1}`,
      '#seed=abc&tier=2.5',
      '#seed=abc&tier=-1',
      '#seed=abc&tier=3x',
    ]) {
      expect(parseHeistLink(bad)).toBeNull();
    }
  });

  it('round-trips and builds full URLs (replacing any old hash)', () => {
    const link = { seed: 'q7x2k9', tier: 6 };
    expect(parseHeistLink(heistLinkHash(link))).toEqual(link);
    expect(heistLinkUrl('https://heist.example/', link)).toBe(
      'https://heist.example/#seed=q7x2k9&tier=6',
    );
    expect(heistLinkUrl('https://u.github.io/memory-heist/#seed=old&tier=1', link)).toBe(
      'https://u.github.io/memory-heist/#seed=q7x2k9&tier=6',
    );
  });
});
