/**
 * Frame-time statistics (pure, no Phaser), used by the performance monitor and its overlay.
 * Inputs are frame durations in ms.
 */
export interface FrameStats {
  readonly frames: number;
  readonly avgFps: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly worstMs: number;
  /** Share of frames slower than 1/60 s (with 10% tolerance for timer jitter). */
  readonly slowShare: number;
}

export const EMPTY_STATS: FrameStats = {
  frames: 0,
  avgFps: 0,
  p50Ms: 0,
  p95Ms: 0,
  p99Ms: 0,
  worstMs: 0,
  slowShare: 0,
};

const SLOW_MS = (1000 / 60) * 1.1;

/** `scratch` (same length or longer) avoids allocating a sorted copy each time. */
export function frameStats(
  deltas: ArrayLike<number>,
  count: number,
  scratch?: Float64Array,
): FrameStats {
  const n = Math.min(count, deltas.length);
  if (n <= 0) return EMPTY_STATS;
  const sorted =
    scratch !== undefined && scratch.length >= n ? scratch.subarray(0, n) : new Float64Array(n);
  let sum = 0;
  let slow = 0;
  for (let i = 0; i < n; i++) {
    const d = deltas[i] ?? 0;
    sorted[i] = d;
    sum += d;
    if (d > SLOW_MS) slow++;
  }
  sorted.sort();
  const at = (q: number): number => sorted[Math.min(n - 1, Math.floor(q * n))] ?? 0;
  return {
    frames: n,
    avgFps: sum > 0 ? (n * 1000) / sum : 0,
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    worstMs: sorted[n - 1] ?? 0,
    slowShare: slow / n,
  };
}

/** Fixed-size ring of recent frame times; no allocation per frame. */
export class FrameRing {
  readonly data: Float32Array;
  private next = 0;
  private filled = 0;

  constructor(size: number) {
    this.data = new Float32Array(size);
  }

  push(ms: number): void {
    this.data[this.next] = ms;
    this.next = (this.next + 1) % this.data.length;
    this.filled = Math.min(this.filled + 1, this.data.length);
  }

  get count(): number {
    return this.filled;
  }

  clear(): void {
    this.next = 0;
    this.filled = 0;
  }
}

/** Dynamic resolution: true once `windows` consecutive window averages fall below `minFps`. */
export class DowngradeGate {
  private low = 0;

  constructor(
    private readonly minFps: number,
    private readonly windows: number,
  ) {}

  /** Feed one window average; returns true when it is time to downgrade. */
  observe(avgFps: number): boolean {
    this.low = avgFps < this.minFps ? this.low + 1 : 0;
    return this.low >= this.windows;
  }

  reset(): void {
    this.low = 0;
  }
}
