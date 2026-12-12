/**
 * Input timing and gesture rules, shared by keyboard, swipe, D-pad and mouse so they all feel
 * the same. Pure: callers pass in timestamps (ms).
 */
import type { Direction } from './grid';

export interface SwipeConfig {
  /** Minimum travel in CSS px before a swipe counts. */
  readonly minDistance: number;
  /** Slower drags are ignored (they read as hesitation, not a swipe). */
  readonly maxDurationMs: number;
  /** Dominant axis must be this many times the other axis; diagonals are ambiguous. */
  readonly axisRatio: number;
}

/** Classifies a drag (dx, dy in CSS px) as a direction, or null if it is not a clear swipe. */
export function classifySwipe(
  dx: number,
  dy: number,
  durationMs: number,
  config: SwipeConfig,
): Direction | null {
  if (durationMs > config.maxDurationMs) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < config.minDistance) return null;
  if (ax >= ay * config.axisRatio) return dx > 0 ? 'right' : 'left';
  if (ay >= ax * config.axisRatio) return dy > 0 ? 'down' : 'up';
  return null;
}

/**
 * Move gate with a one-slot buffer. A move runs at most once per `minIntervalMs`. A move that
 * arrives too early waits in the single slot; anything arriving while the slot is full is
 * dropped (first intent wins). Quick swipes are not lost, and nothing double-fires.
 */
export class MoveQueue {
  private readonly minIntervalMs: number;
  private pending: Direction | null = null;
  private lastMoveAt = Number.NEGATIVE_INFINITY;

  constructor(minIntervalMs: number) {
    this.minIntervalMs = minIntervalMs;
  }

  /** Returns false if the move was dropped because the slot is full. */
  push(dir: Direction): boolean {
    if (this.pending !== null) return false;
    this.pending = dir;
    return true;
  }

  /** Returns the move to perform now, if one is pending and the interval has passed. */
  poll(now: number): Direction | null {
    if (this.pending === null || now - this.lastMoveAt < this.minIntervalMs) return null;
    const dir = this.pending;
    this.pending = null;
    this.lastMoveAt = now;
    return dir;
  }

  get hasPending(): boolean {
    return this.pending !== null;
  }

  /** Drop the pending move (pause, phase change). */
  clear(): void {
    this.pending = null;
  }

  /** Fresh state for a new run. */
  reset(): void {
    this.pending = null;
    this.lastMoveAt = Number.NEGATIVE_INFINITY;
  }
}

/** Press-and-hold auto-repeat for on-screen buttons, mirroring keyboard auto-repeat. */
export class HoldRepeater {
  private readonly delayMs: number;
  private readonly intervalMs: number;
  private held: Direction | null = null;
  private nextAt = 0;

  constructor(delayMs: number, intervalMs: number) {
    this.delayMs = delayMs;
    this.intervalMs = intervalMs;
  }

  /** Starts holding; returns the direction for the immediate first step. */
  press(dir: Direction, now: number): Direction {
    this.held = dir;
    this.nextAt = now + this.delayMs;
    return dir;
  }

  /** Returns a repeat step when due. */
  update(now: number): Direction | null {
    if (this.held === null || now < this.nextAt) return null;
    this.nextAt = now + this.intervalMs;
    return this.held;
  }

  /** Releases the given direction (or any, if omitted). */
  release(dir?: Direction): void {
    if (dir === undefined || dir === this.held) this.held = null;
  }

  get active(): Direction | null {
    return this.held;
  }
}

/**
 * Turns variable frame deltas into whole milliseconds for the deterministic simulation.
 * Fractions carry over between frames, and one frame never advances more than `maxFrameMs`
 * (a stalled tab or debugger pause must not fast-forward the heist).
 */
export class FrameClock {
  private readonly maxFrameMs: number;
  private carry = 0;

  constructor(maxFrameMs: number) {
    this.maxFrameMs = maxFrameMs;
  }

  /** Whole ms to advance this frame. */
  step(deltaMs: number): number {
    const delta = Number.isFinite(deltaMs) ? Math.min(Math.max(deltaMs, 0), this.maxFrameMs) : 0;
    this.carry += delta;
    const whole = Math.floor(this.carry);
    this.carry -= whole;
    return whole;
  }

  reset(): void {
    this.carry = 0;
  }
}
