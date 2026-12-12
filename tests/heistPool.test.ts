import { describe, expect, it } from 'vitest';
import { generateHeist, type Heist } from '../src/logic/generator';
import { gridToRows } from '../src/logic/grid';
import {
  HeistPool,
  type WorkerLike,
  type WorkerRequest,
  type WorkerResponse,
} from '../src/workers/heistPool';

/** A worker that answers on the next tick, like a real one (with structured-clone copies). */
class FakeWorker implements WorkerLike {
  received: WorkerRequest[] = [];
  private onMessage: ((e: MessageEvent<WorkerResponse>) => void) | null = null;
  private onError: ((e: Event) => void) | null = null;
  constructor(private readonly mode: 'ok' | 'crash' = 'ok') {}

  postMessage(message: WorkerRequest): void {
    this.received.push(message);
    setTimeout(() => {
      if (this.mode === 'crash') {
        this.onError?.(new Event('error'));
        return;
      }
      let data: WorkerResponse;
      try {
        data = {
          id: message.id,
          ok: true,
          heist: structuredClone(generateHeist(message.seed, message.tier)),
        };
      } catch (e) {
        data = { id: message.id, ok: false, error: (e as Error).message };
      }
      this.onMessage?.({ data } as MessageEvent<WorkerResponse>);
    }, 0);
  }

  addEventListener(
    type: 'message' | 'error',
    listener: ((e: MessageEvent<WorkerResponse>) => void) | ((e: Event) => void),
  ): void {
    if (type === 'message') this.onMessage = listener as (e: MessageEvent<WorkerResponse>) => void;
    else this.onError = listener as (e: Event) => void;
  }
}

const same = (a: Heist, b: Heist): void => {
  expect(gridToRows(a.grid)).toEqual(gridToRows(b.grid));
  expect(a.hazards).toEqual(b.hazards);
  expect(a.optimal).toEqual(b.optimal);
};

describe('HeistPool', () => {
  it('builds heists in the worker, identical to the main thread, and caches them', async () => {
    const worker = new FakeWorker();
    const pool = new HeistPool({ createWorker: () => worker });
    const a = pool.prepare('pool01', 10);
    const b = pool.prepare('pool01', 10); // de-duplicated while building
    expect(pool.peek('pool01', 10)).toBeNull();
    const heist = await a;
    expect(await b).toBe(heist);
    expect(worker.received).toHaveLength(1);
    same(heist, generateHeist('pool01', 10));
    expect(pool.peek('pool01', 10)).toBe(heist);
    expect(pool.getSync('pool01', 10)).toBe(heist);
  });

  it('keeps only the most recently used heists', () => {
    const pool = new HeistPool({ createWorker: null, cacheSize: 2 });
    pool.getSync('aaa', 1);
    pool.getSync('bbb', 1);
    pool.peek('aaa', 1); // touch
    pool.getSync('ccc', 1);
    expect(pool.peek('aaa', 1)).not.toBeNull();
    expect(pool.peek('bbb', 1)).toBeNull();
    expect(pool.peek('ccc', 1)).not.toBeNull();
  });

  it('falls back to the main thread without workers, or when the worker fails', async () => {
    const direct = new HeistPool({ createWorker: null });
    same(await direct.prepare('pool02', 4), generateHeist('pool02', 4));
    const crashing = new HeistPool({ createWorker: () => new FakeWorker('crash') });
    same(await crashing.prepare('pool03', 6), generateHeist('pool03', 6));
    const throwing = new HeistPool({
      createWorker: () => {
        throw new Error('no module workers');
      },
    });
    same(await throwing.prepare('pool04', 2), generateHeist('pool04', 2));
  });

  it('rejects invalid requests instead of hanging', async () => {
    const pool = new HeistPool({ createWorker: () => new FakeWorker() });
    await expect(pool.prepare('BAD SEED!', 3)).rejects.toThrow(/Invalid seed/);
    const direct = new HeistPool({ createWorker: null });
    await expect(direct.prepare('BAD SEED!', 3)).rejects.toThrow(/Invalid seed/);
  });
});
