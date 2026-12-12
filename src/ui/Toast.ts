import { MOTION } from '../config/constants';

export interface ToastOptions {
  readonly durationMs?: number;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

/**
 * Small DOM toast (role="status", aria-live) layered over the canvas. DOM rather than Phaser so
 * it survives scene changes and is announced by screen readers.
 */
export class Toast {
  private readonly root: HTMLDivElement;
  private readonly message: HTMLSpanElement;
  private readonly action: HTMLButtonElement;
  private hideTimer: number | undefined;
  private onAction: (() => void) | undefined;
  private readonly queue: { text: string; options: ToastOptions }[] = [];
  private visible = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'toast';
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');
    this.message = document.createElement('span');
    this.action = document.createElement('button');
    this.action.type = 'button';
    this.action.className = 'toast__action';
    this.action.hidden = true;
    this.action.addEventListener('click', () => {
      const handler = this.onAction;
      this.hide();
      handler?.();
    });
    this.root.append(this.message, this.action);
    parent.appendChild(this.root);
  }

  /** Shows now, or after the current toast (startup notices can arrive together). */
  show(text: string, options: ToastOptions = {}): void {
    if (this.visible) {
      if (this.queue.some((q) => q.text === text) || this.message.textContent === text) return;
      this.queue.push({ text, options });
      return;
    }
    this.visible = true;
    this.message.textContent = text;
    this.onAction = options.onAction;
    const hasAction = options.actionLabel !== undefined && options.onAction !== undefined;
    this.action.hidden = !hasAction;
    this.action.textContent = options.actionLabel ?? '';
    this.root.classList.add('toast--visible');
    if (this.hideTimer !== undefined) window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => {
      this.hide();
    }, options.durationMs ?? MOTION.toastMs);
  }

  hide(): void {
    if (this.hideTimer !== undefined) window.clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    this.onAction = undefined;
    this.root.classList.remove('toast--visible');
    this.visible = false;
    const next = this.queue.shift();
    if (next !== undefined) {
      window.setTimeout(() => {
        this.show(next.text, next.options);
      }, 300);
    }
  }
}
