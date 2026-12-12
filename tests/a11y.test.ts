import { describe, expect, it } from 'vitest';
import { AUDIO, HUD_LAYOUT, PARTICLES, TYPE, UI } from '../src/config/constants';

describe('accessibility and performance constants', () => {
  it('never uses text smaller than 16 px', () => {
    for (const size of Object.values(TYPE)) expect(size).toBeGreaterThanOrEqual(16);
  });

  it('keeps touch targets at least 56 px', () => {
    expect(UI.minTouchTarget).toBeGreaterThanOrEqual(56);
    expect(UI.buttonHeight).toBeGreaterThanOrEqual(UI.minTouchTarget);
    expect(HUD_LAYOUT.dpadMinCell).toBeGreaterThanOrEqual(UI.minTouchTarget);
  });

  it('caps particles and audio voices', () => {
    expect(PARTICLES.titleMax).toBeLessThanOrEqual(PARTICLES.sceneMax);
    expect(PARTICLES.glimpseMax).toBeLessThanOrEqual(PARTICLES.sceneMax);
    expect(PARTICLES.sceneMax).toBeLessThanOrEqual(64);
    expect(AUDIO.maxVoices).toBeLessThanOrEqual(16);
    expect(AUDIO.headroom).toBeLessThan(1);
  });
});
