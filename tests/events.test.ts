import { describe, expect, it } from 'vitest';
import { TypedEmitter } from '../src/logic/events';

interface TestEvents {
  ping: number;
  hello: { readonly name: string };
}

describe('TypedEmitter', () => {
  it('delivers payloads to subscribers', () => {
    const bus = new TypedEmitter<TestEvents>();
    const received: number[] = [];
    bus.on('ping', (n) => {
      received.push(n);
    });
    bus.emit('ping', 1);
    bus.emit('ping', 2);
    expect(received).toEqual([1, 2]);
  });

  it('unsubscribes via the returned function and via off()', () => {
    const bus = new TypedEmitter<TestEvents>();
    let calls = 0;
    const listener = (): void => {
      calls++;
    };
    const off = bus.on('ping', listener);
    bus.emit('ping', 1);
    off();
    bus.emit('ping', 2);
    bus.on('ping', listener);
    bus.off('ping', listener);
    bus.emit('ping', 3);
    expect(calls).toBe(1);
    expect(bus.listenerCount('ping')).toBe(0);
  });

  it('once() fires a single time', () => {
    const bus = new TypedEmitter<TestEvents>();
    const names: string[] = [];
    bus.once('hello', ({ name }) => {
      names.push(name);
    });
    bus.emit('hello', { name: 'a' });
    bus.emit('hello', { name: 'b' });
    expect(names).toEqual(['a']);
  });

  it('emitting with no listeners is a no-op, clear() removes everything', () => {
    const bus = new TypedEmitter<TestEvents>();
    expect(() => {
      bus.emit('ping', 1);
    }).not.toThrow();
    bus.on('ping', () => undefined);
    bus.on('hello', () => undefined);
    bus.clear();
    expect(bus.listenerCount('ping') + bus.listenerCount('hello')).toBe(0);
  });
});
