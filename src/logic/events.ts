import type { Settings } from './profile';

/**
 * Minimal typed event emitter. Scenes and logic talk through emitters like this instead of
 * holding references to each other.
 */
export type Listener<T> = (payload: T) => void;

export class TypedEmitter<Events extends object> {
  private listeners: { [K in keyof Events]?: Set<Listener<Events[K]>> } = {};

  /** Subscribe. Returns an unsubscribe function. */
  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    let set = this.listeners[event];
    if (set === undefined) {
      set = new Set<Listener<Events[K]>>();
      this.listeners[event] = set;
    }
    set.add(listener);
    return () => {
      this.off(event, listener);
    };
  }

  once<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    const off = this.on(event, (payload) => {
      off();
      listener(payload);
    });
    return off;
  }

  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void {
    this.listeners[event]?.delete(listener);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners[event];
    if (set === undefined) return;
    for (const listener of set) listener(payload);
  }

  listenerCount(event: keyof Events): number {
    return this.listeners[event]?.size ?? 0;
  }

  clear(): void {
    this.listeners = {};
  }
}

/** App-level events (service worker, visibility, toasts). Gameplay events join in M3+. */
export interface AppEvents {
  'app:visibility': { readonly hidden: boolean };
  'app:offline-ready': undefined;
  'app:update-ready': { readonly reload: () => void };
  'settings:changed': Settings;
  /** Screen-reader announcement (ui/Announcer.ts). */
  'a11y:announce': { readonly message: string; readonly urgent?: boolean };
  'ui:toast': {
    readonly message: string;
    readonly durationMs?: number;
    readonly actionLabel?: string;
    readonly onAction?: () => void;
  };
}

export const appBus = new TypedEmitter<AppEvents>();
