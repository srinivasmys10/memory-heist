import { describe, expect, it } from 'vitest';
import { INPUT } from '../src/config/constants';
import { FrameClock, HoldRepeater, MoveQueue, classifySwipe } from '../src/logic/input';

const SWIPE = INPUT.swipe;

describe('classifySwipe', () => {
  it('detects the four directions', () => {
    expect(classifySwipe(40, 2, 100, SWIPE)).toBe('right');
    expect(classifySwipe(-40, 5, 100, SWIPE)).toBe('left');
    expect(classifySwipe(3, 40, 100, SWIPE)).toBe('down');
    expect(classifySwipe(-6, -40, 100, SWIPE)).toBe('up');
  });

  it('ignores short drags, slow drags and diagonals', () => {
    expect(classifySwipe(10, 0, 100, SWIPE)).toBeNull();
    expect(classifySwipe(60, 0, SWIPE.maxDurationMs + 1, SWIPE)).toBeNull();
    expect(classifySwipe(40, 38, 100, SWIPE)).toBeNull();
  });
});

describe('MoveQueue', () => {
  const INTERVAL = 150;

  it('runs the first move immediately', () => {
    const q = new MoveQueue(INTERVAL);
    q.push('up');
    expect(q.poll(1000)).toBe('up');
    expect(q.poll(1001)).toBeNull();
  });

  it('holds an early move until the interval has passed', () => {
    const q = new MoveQueue(INTERVAL);
    q.push('up');
    q.poll(1000);
    q.push('left');
    expect(q.poll(1100)).toBeNull();
    expect(q.hasPending).toBe(true);
    expect(q.poll(1150)).toBe('left');
  });

  it('buffers at most one move: extra input is dropped, never double-fired', () => {
    const q = new MoveQueue(INTERVAL);
    q.push('up');
    q.poll(0);
    expect(q.push('right')).toBe(true);
    expect(q.push('down')).toBe(false);
    expect(q.push('down')).toBe(false);
    const fired: string[] = [];
    for (let t = 0; t <= 1000; t += 16) {
      const dir = q.poll(t);
      if (dir !== null) fired.push(dir);
    }
    expect(fired).toEqual(['right']);
  });

  it('paces held-key auto-repeat to the interval', () => {
    const q = new MoveQueue(INTERVAL);
    let moves = 0;
    for (let t = 0; t < 1000; t += 30) {
      q.push('right'); // OS key repeat every 30 ms
      if (q.poll(t) !== null) moves++;
    }
    expect(moves).toBe(Math.ceil(1000 / 150)); // 0, 150, 300 ... 900
  });

  it('clear() drops the pending move, reset() also allows an immediate move', () => {
    const q = new MoveQueue(INTERVAL);
    q.push('up');
    q.poll(500);
    q.push('down');
    q.clear();
    expect(q.poll(10_000)).toBeNull();
    q.reset();
    q.push('left');
    expect(q.poll(0)).toBe('left');
  });
});

describe('HoldRepeater', () => {
  it('steps on press, then repeats after the delay at the interval', () => {
    const r = new HoldRepeater(300, 150);
    expect(r.press('up', 0)).toBe('up');
    expect(r.update(299)).toBeNull();
    expect(r.update(300)).toBe('up');
    expect(r.update(449)).toBeNull();
    expect(r.update(450)).toBe('up');
  });

  it('stops on release, and ignores releasing a different direction', () => {
    const r = new HoldRepeater(300, 150);
    r.press('left', 0);
    r.release('right');
    expect(r.active).toBe('left');
    r.release('left');
    expect(r.update(1000)).toBeNull();
    r.press('down', 0);
    r.release();
    expect(r.active).toBeNull();
  });
});

describe('FrameClock', () => {
  it('turns fractional frame deltas into whole ms without drift', () => {
    const clock = new FrameClock(100);
    let total = 0;
    for (let i = 0; i < 600; i++) total += clock.step(1000 / 60);
    // 600 frames of 16.667 ms = 10 s; at most the final fraction is still carried.
    expect(total).toBeGreaterThanOrEqual(9999);
    expect(total).toBeLessThanOrEqual(10000);
  });

  it('clamps long stalls and ignores bad deltas', () => {
    const clock = new FrameClock(100);
    expect(clock.step(5000)).toBe(100);
    expect(clock.step(-20)).toBe(0);
    expect(clock.step(Number.NaN)).toBe(0);
  });
});
