/**
 * DOM dialogs over the canvas, for anything that needs real text input or files: profile names,
 * save codes, imports, confirmations. DOM rather than Phaser so the on-screen keyboard, paste,
 * screen readers and file pickers all work natively.
 *
 * Events inside a dialog are stopped at the backdrop, so Phaser's window-level keyboard and
 * pointer listeners (and the page gesture locks in main.ts) never see them.
 */
import { SAVE } from '../config/constants';
import { normalizeSeed } from '../logic/rng';
import { AVATAR_COLORS } from '../config/palette';
import { AVATAR_SHAPES, type Avatar } from '../logic/profile';
import type { ExportBundle, ImportResult } from '../logic/saveCodec';
import type { ImportMode } from '../storage/store';
import { avatarSvg } from './Avatar';

type Variant = 'primary' | 'secondary' | 'danger';

interface Shell {
  readonly body: HTMLDivElement;
  readonly actions: HTMLDivElement;
  button(label: string, variant: Variant, onClick: () => void): HTMLButtonElement;
  close(): void;
  focusFirst(): void;
}

const STOPPED = [
  'keydown',
  'keyup',
  'keypress',
  'pointerdown',
  'pointerup',
  'pointermove',
  'mousedown',
  'mouseup',
  'mousemove',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'wheel',
  'dblclick',
  'contextmenu',
  'gesturestart',
  'gesturechange',
];

let openCount = 0;

export function isDialogOpen(): boolean {
  return openCount > 0;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Builds the modal frame. `onCancel` runs on Escape or a backdrop click. */
function shell(title: string, onCancel: () => void): Shell {
  const backdrop = el('div', 'dialog-backdrop');
  const box = el('div', 'dialog');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const heading = el('h2', 'dialog__title', title);
  heading.id = `dialog-title-${Date.now().toString(36)}`;
  box.setAttribute('aria-labelledby', heading.id);
  const body = el('div', 'dialog__body');
  const actions = el('div', 'dialog__actions');
  box.append(heading, body, actions);
  backdrop.append(box);
  for (const type of STOPPED) backdrop.addEventListener(type, (e) => e.stopPropagation());
  backdrop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    } else if (e.key === 'Tab') {
      trapFocus(box, e);
    }
  });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onCancel();
  });
  document.body.append(backdrop);
  openCount++;
  let closed = false;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return {
    body,
    actions,
    button(label, variant, onClick) {
      const b = el('button', `dialog__button dialog__button--${variant}`, label);
      b.type = 'button';
      b.addEventListener('click', onClick);
      actions.append(b);
      return b;
    },
    close() {
      if (closed) return;
      closed = true;
      openCount--;
      backdrop.remove();
      previous?.focus();
    },
    focusFirst() {
      const target = box.querySelector<HTMLElement>('input, textarea, button');
      target?.focus();
    },
  };
}

function trapFocus(box: HTMLElement, e: KeyboardEvent): void {
  const items = [
    ...box.querySelectorAll<HTMLElement>('input, textarea, button, [tabindex="0"]'),
  ].filter((x) => !x.hidden && x.offsetParent !== null);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function paragraph(text: string, className = 'dialog__text'): HTMLParagraphElement {
  return el('p', className, text);
}

// ---------------------------------------------------------------- simple dialogs

export interface Choice<T> {
  readonly label: string;
  readonly value: T;
  readonly variant?: Variant;
}

export function choiceDialog<T>(
  title: string,
  message: string,
  choices: readonly Choice<T>[],
  cancelLabel = 'Cancel',
): Promise<T | null> {
  return new Promise((resolve) => {
    const s = shell(title, () => {
      s.close();
      resolve(null);
    });
    if (message !== '') for (const line of message.split('\n')) s.body.append(paragraph(line));
    for (const c of choices) {
      s.button(c.label, c.variant ?? 'secondary', () => {
        s.close();
        resolve(c.value);
      });
    }
    s.button(cancelLabel, 'secondary', () => {
      s.close();
      resolve(null);
    });
    s.focusFirst();
  });
}

export async function confirmDialog(
  title: string,
  message: string,
  confirmLabel: string,
  danger = false,
): Promise<boolean> {
  const result = await choiceDialog(title, message, [
    { label: confirmLabel, value: true, variant: danger ? 'danger' : 'primary' },
  ]);
  return result === true;
}

// ---------------------------------------------------------------- profile name + avatar

export interface ProfileInput {
  readonly name: string;
  readonly avatar: Avatar;
}

export interface ProfileDialogOptions {
  readonly title: string;
  readonly intro?: string;
  readonly name: string;
  readonly avatar: Avatar;
  readonly confirmLabel: string;
  /** Extra action (e.g. "Import a save instead"); resolves to 'extra'. */
  readonly extraLabel?: string;
  readonly cancellable: boolean;
}

export function profileDialog(o: ProfileDialogOptions): Promise<ProfileInput | 'extra' | null> {
  return new Promise((resolve) => {
    let avatar = o.avatar;
    const cancel = (): void => {
      if (!o.cancellable) return;
      s.close();
      resolve(null);
    };
    const s = shell(o.title, cancel);
    if (o.intro !== undefined) s.body.append(paragraph(o.intro));

    const label = el('label', 'dialog__label', 'Name');
    const input = el('input', 'dialog__input');
    input.type = 'text';
    input.value = o.name;
    input.maxLength = SAVE.nameMaxLength * 2;
    input.setAttribute('autocomplete', 'nickname');
    input.spellcheck = false;
    label.append(input);

    const preview = el('div', 'dialog__avatar-preview');
    const shapes = el('div', 'dialog__swatches');
    shapes.setAttribute('role', 'group');
    shapes.setAttribute('aria-label', 'Shape');
    const colors = el('div', 'dialog__swatches');
    colors.setAttribute('role', 'group');
    colors.setAttribute('aria-label', 'Colour');
    const shapeButtons: HTMLButtonElement[] = [];
    const colorButtons: HTMLButtonElement[] = [];

    const refresh = (): void => {
      preview.innerHTML = avatarSvg(avatar, 72);
      shapeButtons.forEach((b, i) => {
        const shape = AVATAR_SHAPES[i] ?? 'circle';
        b.innerHTML = avatarSvg({ shape, color: avatar.color }, 40);
        b.setAttribute('aria-pressed', String(shape === avatar.shape));
      });
      colorButtons.forEach((b, i) => {
        b.innerHTML = avatarSvg({ shape: avatar.shape, color: i }, 40);
        b.setAttribute('aria-pressed', String(i === avatar.color));
      });
    };
    AVATAR_SHAPES.forEach((shape) => {
      const b = el('button', 'dialog__swatch');
      b.type = 'button';
      b.setAttribute('aria-label', shape);
      b.addEventListener('click', () => {
        avatar = { ...avatar, shape };
        refresh();
      });
      shapeButtons.push(b);
      shapes.append(b);
    });
    AVATAR_COLORS.forEach((_, i) => {
      const b = el('button', 'dialog__swatch');
      b.type = 'button';
      b.setAttribute('aria-label', `Colour ${i + 1}`);
      b.addEventListener('click', () => {
        avatar = { ...avatar, color: i };
        refresh();
      });
      colorButtons.push(b);
      colors.append(b);
    });
    refresh();
    s.body.append(
      label,
      preview,
      paragraph('Shape', 'dialog__small'),
      shapes,
      paragraph('Colour', 'dialog__small'),
      colors,
    );

    const done = (): void => {
      s.close();
      resolve({ name: input.value, avatar });
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        done();
      }
    });
    s.button(o.confirmLabel, 'primary', done);
    if (o.extraLabel !== undefined) {
      s.button(o.extraLabel, 'secondary', () => {
        s.close();
        resolve('extra');
      });
    }
    if (o.cancellable) s.button('Cancel', 'secondary', cancel);
    input.focus();
    input.select();
  });
}

// ---------------------------------------------------------------- seed

export interface SeedDialogResult {
  readonly seed: string;
}

/** Ask for a heist seed, validated like any other seed input. */
export function seedDialog(initial?: string): Promise<SeedDialogResult | null> {
  return new Promise((resolve) => {
    const s = shell('Custom seed', () => {
      s.close();
      resolve(null);
    });
    s.body.append(
      paragraph(
        'A seed picks the heist (seed, tier). The same seed + tier is the same room for everyone.',
      ),
    );
    const input = el('input', 'dialog__input');
    input.type = 'text';
    input.value = initial ?? '';
    input.setAttribute('autocomplete', 'off');
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Seed');
    const message = el('div', 'dialog__message');
    message.setAttribute('role', 'alert');
    s.body.append(input, message);
    const showError = (): void => {
      message.replaceChildren();
      message.className = 'dialog__message dialog__message--error';
      message.append(paragraph('Enter 1-12 lowercase letters or digits.'));
    };
    const confirm = (): void => {
      const seed = normalizeSeed(input.value);
      if (seed === null) {
        showError();
        return;
      }
      s.close();
      resolve({ seed });
    };
    s.button('Set seed', 'primary', confirm);
    s.button('Cancel', 'secondary', () => {
      s.close();
      resolve(null);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        confirm();
      }
    });
    input.focus();
  });
}

// ---------------------------------------------------------------- export

/** Async Clipboard API only (needs a secure origin and a user gesture). */
export async function copyToClipboard(text: string): Promise<boolean> {
  const clip = (navigator as { clipboard?: { writeText?: (t: string) => Promise<void> } })
    .clipboard;
  if (clip?.writeText === undefined) return false;
  try {
    await clip.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string, fallback: HTMLTextAreaElement): Promise<boolean> {
  if (await copyToClipboard(text)) return true;
  fallback.focus();
  fallback.select();
  try {
    // Deprecated but still the only option on insecure origins and some older Safari versions.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

function download(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function exportDialog(bundle: ExportBundle, name: string): Promise<void> {
  return new Promise((resolve) => {
    const s = shell('Export save', () => {
      s.close();
      resolve();
    });
    s.body.append(
      paragraph(
        `This is ${name}'s progress. Paste the code on another device (Profile, Import save), or keep the file somewhere safe.`,
      ),
    );
    const code = el('textarea', 'dialog__code');
    code.readOnly = true;
    code.value = bundle.code;
    code.rows = 5;
    code.setAttribute('aria-label', 'Save code');
    code.addEventListener('focus', () => {
      code.select();
    });
    const status = paragraph(`${bundle.code.length.toLocaleString()} characters.`, 'dialog__small');
    status.setAttribute('role', 'status');
    s.body.append(code, status);
    s.button('Copy code', 'primary', () => {
      void copyText(bundle.code, code).then((ok) => {
        status.textContent = ok
          ? 'Copied to the clipboard.'
          : 'Copy failed: select the code and copy it by hand.';
      });
    });
    s.button('Download file', 'secondary', () => {
      download(bundle.fileName, bundle.file);
      status.textContent = `Saved as ${bundle.fileName}.`;
    });
    s.button('Close', 'secondary', () => {
      s.close();
      resolve();
    });
    s.focusFirst();
  });
}

/** Shows text to copy by hand when the clipboard is unavailable (e.g. a heist link). */
export function copyDialog(title: string, message: string, text: string): Promise<void> {
  return new Promise((resolve) => {
    const s = shell(title, () => {
      s.close();
      resolve();
    });
    s.body.append(paragraph(message));
    const box = el('textarea', 'dialog__code');
    box.readOnly = true;
    box.rows = 3;
    box.value = text;
    box.setAttribute('aria-label', title);
    box.addEventListener('focus', () => {
      box.select();
    });
    const status = paragraph('', 'dialog__small');
    status.setAttribute('role', 'status');
    s.body.append(box, status);
    s.button('Copy', 'primary', () => {
      void copyText(text, box).then((ok) => {
        status.textContent = ok ? 'Copied.' : 'Select the text and copy it by hand.';
      });
    });
    s.button('Close', 'secondary', () => {
      s.close();
      resolve();
    });
    box.focus();
  });
}

// ---------------------------------------------------------------- import

const MODE_TEXT: Readonly<Record<ImportMode, { label: string; help: string }>> = {
  merge: {
    label: 'Merge',
    help: 'Merge keeps the best of both: higher tier, all results, best scores and streaks.',
  },
  replace: { label: 'Replace', help: 'Replace overwrites this profile with the imported one.' },
  new: { label: 'Add as new profile', help: 'Add it as a separate profile on this device.' },
};

function describeDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export interface ImportChoice {
  readonly result: Extract<ImportResult, { ok: true }>;
  readonly mode: ImportMode;
}

/** Paste or choose a file, check it, show a summary, then pick a mode. Never applies anything. */
export function importDialog(
  modes: readonly ImportMode[],
  check: (text: string) => ImportResult,
): Promise<ImportChoice | null> {
  return new Promise((resolve) => {
    const s = shell('Import save', () => {
      s.close();
      resolve(null);
    });
    s.body.append(
      paragraph('Paste a save code, or choose a save file exported from Memory Heist.'),
    );
    const text = el('textarea', 'dialog__code');
    text.rows = 5;
    text.placeholder = 'MH1-…';
    text.spellcheck = false;
    text.setAttribute('aria-label', 'Save code');
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    const message = el('div', 'dialog__message');
    message.setAttribute('role', 'alert');
    s.body.append(text, file, message);

    const modeButtons: HTMLButtonElement[] = [];
    let current: Extract<ImportResult, { ok: true }> | null = null;

    const show = (result: ImportResult): void => {
      message.replaceChildren();
      current = result.ok ? result : null;
      for (const b of modeButtons) b.hidden = !result.ok;
      if (!result.ok) {
        message.className = 'dialog__message dialog__message--error';
        message.append(paragraph(result.message));
        return;
      }
      const m = result.summary;
      message.className = 'dialog__message dialog__message--ok';
      message.append(
        paragraph(`${m.name} · Tier ${m.tier} (unlocked up to ${m.unlockedTier})`),
        paragraph(`${m.heistsPlayed} heists played · last played ${describeDate(m.lastPlayedAt)}`),
        ...modes.map((mode) => paragraph(MODE_TEXT[mode].help, 'dialog__small')),
      );
    };

    const checkText = (): void => {
      show(check(text.value));
    };
    s.button('Check code', 'primary', checkText);
    s.button('Choose file', 'secondary', () => {
      file.click();
    });
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      if (f === undefined) return;
      if (f.size > SAVE.maxImportChars) {
        show(check('x'.repeat(SAVE.maxImportChars + 1)));
        return;
      }
      void f.text().then((content) => {
        text.value = '';
        show(check(content));
      });
    });
    for (const mode of modes) {
      const b = s.button(MODE_TEXT[mode].label, mode === 'replace' ? 'danger' : 'primary', () => {
        if (current === null) return;
        s.close();
        resolve({ result: current, mode });
      });
      b.hidden = true;
      modeButtons.push(b);
    }
    s.button('Cancel', 'secondary', () => {
      s.close();
      resolve(null);
    });
    text.focus();
  });
}
