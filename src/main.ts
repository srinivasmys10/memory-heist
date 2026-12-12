import './style.css';
import * as Phaser from 'phaser';
import { registerSW } from 'virtual:pwa-register';
import { DEFAULT_PALETTE, cssColor } from './config/palette';
import { appBus } from './logic/events';
import { BootScene } from './scenes/Boot';
import { BriefingScene } from './scenes/Briefing';
import { GameScene } from './scenes/Game';
import { HowToPlayScene } from './scenes/HowToPlay';
import { PauseScene } from './scenes/Pause';
import { ProfileScene } from './scenes/Profile';
import { ProfilePickerScene } from './scenes/ProfilePicker';
import { ResultScene } from './scenes/Result';
import { SettingsScene } from './scenes/Settings';
import { StatsScene } from './scenes/Stats';
import { TitleScene } from './scenes/Title';
import { initialScaleSize, trackDeviceResolution } from './ui/display';
import { parseHeistLink } from './logic/links';
import { MOTION, SCENES } from './config/constants';
import { setPendingLink } from './scenes/heistData';
import { browserBackend, getStore, initStore } from './storage/store';
import { motionReduced } from './ui/layout';
import { Toast } from './ui/Toast';
import { audio, installAudioUnlock } from './audio/AudioEngine';
import { Announcer } from './ui/Announcer';
import { PerfMonitor } from './ui/PerfMonitor';

/**
 * The whole page is the game: block pinch-zoom, double-tap zoom, pull-to-refresh, long-press.
 * Dialogs (ui/Dialog.ts) stop their own events before they reach these listeners.
 */
function lockPageGestures(target: HTMLElement): void {
  const block = (event: Event): void => {
    event.preventDefault();
  };
  // iOS Safari pinch gestures (non-standard events; ignores user-scalable=no).
  document.addEventListener('gesturestart', block, { passive: false });
  document.addEventListener('gesturechange', block, { passive: false });
  document.addEventListener('dblclick', block, { passive: false });
  document.addEventListener('touchmove', block, { passive: false });
  target.addEventListener('contextmenu', block);
}

const parent = document.getElementById('game');
if (parent === null) throw new Error('Missing #game container');
lockPageGestures(parent);

const toast = new Toast(document.body);
appBus.on('ui:toast', ({ message, durationMs, actionLabel, onAction }) => {
  toast.show(message, { durationMs, actionLabel, onAction });
});

// Saves: localStorage when it really works, else memory for this tab only.
const { backend, persistent } = browserBackend();
const storageApi = (navigator as { storage?: { persist?: () => Promise<boolean> } }).storage;
const store = initStore({
  backend,
  persistent,
  requestPersist: () =>
    storageApi?.persist === undefined ? Promise.resolve(false) : storageApi.persist(),
});
const NOTICE_MS = 9000;
if (!persistent) {
  appBus.emit('ui:toast', {
    message:
      "This browser isn't keeping data (private browsing or storage blocked). Progress lasts until you close the tab: use Profile, Export save to keep it.",
    durationMs: NOTICE_MS,
  });
}
if (store.loadIssue === 'unreadable') {
  appBus.emit('ui:toast', {
    message:
      "Your saved progress couldn't be read, so a fresh save was started. The old data was kept as a backup in this browser.",
    durationMs: NOTICE_MS,
  });
} else if (store.loadIssue === 'newer') {
  appBus.emit('ui:toast', {
    message:
      'Your save was made by a newer version of the game, so this tab will not touch it. Reload to update and carry on.',
    durationMs: NOTICE_MS,
  });
}
if (store.droppedStaleRun) {
  appBus.emit('ui:toast', {
    message:
      "The game was updated, so your interrupted heist couldn't be resumed. All your progress is safe.",
    durationMs: NOTICE_MS,
  });
}

// Full device-pixel rendering: Scale mode NONE, sized and zoomed by ui/display.ts.
const initialSize = initialScaleSize();

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent,
  backgroundColor: cssColor(DEFAULT_PALETTE.ink),
  scale: {
    mode: Phaser.Scale.ScaleModes.NONE,
    autoCenter: Phaser.Scale.Center.NO_CENTER,
    width: initialSize.width,
    height: initialSize.height,
    zoom: initialSize.zoom,
  },
  render: { antialias: true, powerPreference: 'high-performance' },
  // All sound is our own Web Audio engine (audio/AudioEngine.ts); Phaser's is not needed.
  audio: { noAudio: true },
  input: { activePointers: 2 },
  fps: { target: 60 },
  disableContextMenu: true,
  banner: false,
  scene: [
    BootScene,
    TitleScene,
    ProfilePickerScene,
    BriefingScene,
    GameScene,
    PauseScene,
    ResultScene,
    StatsScene,
    ProfileScene,
    SettingsScene,
    HowToPlayScene,
  ],
});

trackDeviceResolution(game, parent);

// Reduced motion for the DOM layers (toasts, dialogs) follows the same setting as the canvas.
const applyMotionClass = (): void => {
  document.documentElement.classList.toggle(
    'reduce-motion',
    motionReduced(getStore().settings.reducedMotion),
  );
};
applyMotionClass();
appBus.on('settings:changed', applyMotionClass);

/** Shared heist links: #seed=abc123&tier=4 opens that heist (after profile creation if needed). */
function takeLinkFromUrl(): boolean {
  const link = parseHeistLink(window.location.hash);
  if (link === null) return false;
  setPendingLink(link);
  // Drop the hash so a reload does not reopen it; the result screen can copy it again.
  history.replaceState(null, '', window.location.pathname + window.location.search);
  return true;
}
takeLinkFromUrl();
window.addEventListener('hashchange', () => {
  if (!takeLinkFromUrl()) return;
  if (game.scene.isActive(SCENES.title)) {
    game.scene.getScene(SCENES.title)?.scene.restart();
  } else {
    appBus.emit('ui:toast', {
      message: 'Heist link ready: it opens when you are back on the title screen.',
    });
  }
});

// Audio: unlocked by the first gesture, follows the sound settings, sleeps when hidden.
installAudioUnlock();
const applySound = (): void => {
  const settings = getStore().settings;
  audio.configure(settings.soundOn, settings.masterVolume);
};
applySound();
appBus.on('settings:changed', applySound);
appBus.on('app:visibility', ({ hidden }) => {
  audio.setHidden(hidden);
});

// Screen-reader announcements.
const announcer = new Announcer(document.body);
appBus.on('a11y:announce', ({ message, urgent }) => {
  announcer.say(message, urgent === true);
});

// Frame-time monitor: dynamic resolution always; the overlay with `?perf` in the URL.
new PerfMonitor(game, new URLSearchParams(window.location.search).has('perf'));

// Visibility events are forwarded on the bus; from M7 the run-save listens for these.
document.addEventListener('visibilitychange', () => {
  appBus.emit('app:visibility', { hidden: document.visibilityState === 'hidden' });
});
window.addEventListener('pagehide', () => {
  appBus.emit('app:visibility', { hidden: true });
});
window.addEventListener('pageshow', () => {
  appBus.emit('app:visibility', { hidden: document.visibilityState === 'hidden' });
});

// Service worker (production builds). registerType is 'autoUpdate': the new worker installs and
// takes control on its own. We intercept the forced page reload so it never interrupts a heist,
// and offer it in a toast instead; ignoring it applies the update on the next launch.
registerSW({
  immediate: true,
  onOfflineReady() {
    appBus.emit('app:offline-ready', undefined);
    appBus.emit('ui:toast', { message: 'Ready to play offline.' });
  },
  onNeedReload() {
    const reload = (): void => {
      window.location.reload();
    };
    appBus.emit('app:update-ready', { reload });
    appBus.emit('ui:toast', {
      message: 'An update is ready.',
      actionLabel: 'Reload',
      onAction: reload,
      durationMs: MOTION.updateToastMs,
    });
  },
  onRegisterError(error: unknown) {
    console.warn('Service worker registration failed', error);
  },
});

if (import.meta.env.DEV) {
  // Handy for poking at the game from DevTools during development.
  Object.assign(window, { memoryHeist: game });
}
