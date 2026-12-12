/**
 * Screen-reader announcements (a visually hidden aria-live region). The canvas is opaque to
 * assistive tech, so scenes announce phase changes, outcomes and the focused menu item.
 * Supplementary only: everything is also on screen.
 */
export class Announcer {
  private readonly polite: HTMLDivElement;
  private readonly assertive: HTMLDivElement;
  private last = '';
  private lastAt = 0;

  constructor(parent: HTMLElement) {
    this.polite = this.region('polite');
    this.assertive = this.region('assertive');
    parent.append(this.polite, this.assertive);
  }

  say(message: string, urgent = false): void {
    const now = performance.now();
    if (message === this.last && now - this.lastAt < 1500) return;
    this.last = message;
    this.lastAt = now;
    const target = urgent ? this.assertive : this.polite;
    // Clearing first makes repeated identical messages announce again.
    target.textContent = '';
    window.setTimeout(() => {
      target.textContent = message;
    }, 30);
  }

  private region(level: 'polite' | 'assertive'): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'sr-only';
    el.setAttribute('aria-live', level);
    el.setAttribute('aria-atomic', 'true');
    el.setAttribute('role', level === 'assertive' ? 'alert' : 'status');
    return el;
  }
}
