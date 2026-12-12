import { describe, expect, it } from 'vitest';
import { DowngradeGate, FrameRing, frameStats } from '../src/ui/perfStats';

describe('frameStats', () => {
  it('summarises a steady 60 FPS run', () => {
    const d = new Float32Array(120).fill(1000 / 60);
    const s = frameStats(d, d.length);
    expect(s.avgFps).toBeCloseTo(60, 3);
    expect(s.p95Ms).toBeCloseTo(16.667, 2);
    expect(s.slowShare).toBe(0);
  });

  it('reports percentiles, the worst frame and the slow share', () => {
    const d = [...Array.from({ length: 95 }, () => 16), 20, 25, 30, 40, 100];
    const s = frameStats(d, d.length);
    expect(s.frames).toBe(100);
    expect(s.p50Ms).toBe(16);
    expect(s.p95Ms).toBe(20);
    expect(s.p99Ms).toBe(100);
    expect(s.worstMs).toBe(100);
    expect(s.slowShare).toBe(0.05);
    expect(frameStats([], 0).frames).toBe(0);
  });

  it('reuses a scratch buffer', () => {
    const scratch = new Float64Array(8);
    expect(frameStats([10, 20, 30], 3, scratch).p50Ms).toBe(20);
  });
});

describe('FrameRing / DowngradeGate', () => {
  it('keeps the last N frames', () => {
    const r = new FrameRing(3);
    [1, 2, 3, 4].forEach((v) => {
      r.push(v);
    });
    expect(r.count).toBe(3);
    expect([...r.data].sort()).toEqual([2, 3, 4]);
    r.clear();
    expect(r.count).toBe(0);
  });

  it('downgrades only after consecutive slow windows', () => {
    const g = new DowngradeGate(50, 2);
    expect(g.observe(45)).toBe(false);
    expect(g.observe(58)).toBe(false);
    expect(g.observe(45)).toBe(false);
    expect(g.observe(40)).toBe(true);
  });
});
