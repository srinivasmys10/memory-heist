import { SCENES, SOUND } from '../config/constants';
import { ASSISTS } from '../config/tiers';
import { CUE_MODES, MOTION_MODES, type Settings } from '../logic/profile';
import { getSettings, getStore, updateSettings } from '../storage/store';
import { choiceDialog, confirmDialog, exportDialog } from '../ui/Dialog';
import { StubScene, type StubAction } from './BaseScene';

const SECTIONS = ['main', 'controls', 'display', 'sound', 'assists', 'data'] as const;
type Section = (typeof SECTIONS)[number];

const TITLES: Readonly<Record<Section, string>> = {
  main: 'Settings',
  controls: 'Controls',
  display: 'Display & motion',
  sound: 'Sound',
  assists: 'Assists',
  data: 'Your data',
};

const BLURBS: Readonly<Record<Section, string>> = {
  main: 'Saved with your profile. Keyboard (arrows / WASD, Space, Q, P) and mouse always work.',
  controls:
    'Touch: tap the on-screen D-pad, or swipe anywhere on the room. Left-handed puts the controls on the left.',
  display:
    'Shapes always tell tiles apart, so colour is never the only cue. Reduced motion turns off sweeps, slides and replays.',
  sound:
    'Soft ambience, footsteps and gentle cues, all generated in the browser. Sound is supplementary: the game is fully playable muted.',
  assists:
    'Guard cues: a footstep ripple and a soft edge glow when a guard is within 2 tiles (never its position). Extended glimpse gives you longer to memorise; those runs are flagged and never count as personal bests.',
  data: 'Progress lives in this browser. Export your save before clearing data or switching browser.',
};

const MOTION_NAMES = { system: 'Follow device', on: 'On', off: 'Off' } as const;
const CUE_NAMES = { auto: 'Auto (by tier)', on: 'On', off: 'Off' } as const;
const onOff = (v: boolean): string => (v ? 'On' : 'Off');

function cycle<T>(values: readonly T[], current: T): T {
  const i = values.indexOf(current);
  return values[(i + 1) % values.length] ?? current;
}

function readSection(data: object): Section {
  const v: unknown = 'section' in data ? data.section : undefined;
  return SECTIONS.find((s) => s === v) ?? 'main';
}

export class SettingsScene extends StubScene {
  private section: Section = 'main';

  constructor() {
    super(SCENES.settings, { heading: 'Settings', blurb: '', milestone: '' });
  }

  protected override headingFor(data: object): string {
    this.section = readSection(data);
    return TITLES[this.section];
  }

  protected override blurbFor(): string {
    return BLURBS[this.section];
  }

  protected override back(): void {
    if (this.section === 'main') this.go(SCENES.title);
    else this.go(SCENES.settings, { section: 'main' });
  }

  /** A toggle that rewrites its own label. */
  private toggle(
    label: (s: Settings) => string,
    next: (s: Settings) => Partial<Settings>,
    redraw = false,
  ): StubAction {
    return {
      label: label(getSettings()),
      onPress: (button) => {
        const s = updateSettings(next(getSettings()));
        if (redraw)
          this.refresh(); // palette or motion changed: rebuild with it
        else button.setLabel(label(s));
      },
    };
  }

  protected override actions(): StubAction[] {
    switch (this.section) {
      case 'main':
        return (['controls', 'display', 'sound', 'assists', 'data'] as const).map((section) => ({
          label: TITLES[section],
          onPress: () => {
            this.go(SCENES.settings, { section });
          },
        }));
      case 'controls':
        return [
          this.toggle(
            (s) => `Touch controls: ${s.controlScheme === 'dpad' ? 'D-pad' : 'Swipe'}`,
            (s) => ({ controlScheme: s.controlScheme === 'dpad' ? 'swipe' : 'dpad' }),
          ),
          this.toggle(
            (s) => `Layout: ${s.handedness === 'right' ? 'Right-handed' : 'Left-handed'}`,
            (s) => ({ handedness: s.handedness === 'right' ? 'left' : 'right' }),
          ),
          this.toggle(
            (s) => `Haptics: ${onOff(s.haptics)}`,
            (s) => ({ haptics: !s.haptics }),
          ),
        ];
      case 'display':
        return [
          this.toggle(
            (s) => `Reduced motion: ${MOTION_NAMES[s.reducedMotion]}`,
            (s) => ({ reducedMotion: cycle(MOTION_MODES, s.reducedMotion) }),
            true,
          ),
          this.toggle(
            (s) => `High contrast: ${onOff(s.highContrast)}`,
            (s) => ({ highContrast: !s.highContrast }),
            true,
          ),
          this.toggle(
            (s) => `Colour-blind palette: ${onOff(s.colorBlind)}`,
            (s) => ({ colorBlind: !s.colorBlind }),
            true,
          ),
        ];
      case 'sound':
        return [
          this.toggle(
            (s) => `Sound: ${onOff(s.soundOn)}`,
            (s) => ({ soundOn: !s.soundOn }),
          ),
          this.toggle(
            (s) => `Volume: ${Math.round(s.masterVolume * 100)}%`,
            (s) => {
              const steps: readonly number[] = SOUND.volumeSteps;
              const i = steps.findIndex((v) => v >= s.masterVolume - 1e-6);
              return { masterVolume: steps[(i + 1) % steps.length] ?? SOUND.defaultVolume };
            },
          ),
        ];
      case 'assists':
        return [
          this.toggle(
            (s) => `Guard cues: ${CUE_NAMES[s.awarenessCues]}`,
            (s) => ({ awarenessCues: cycle(CUE_MODES, s.awarenessCues) }),
          ),
          this.toggle(
            (s) => `Extended glimpse: ${s.glimpseAssist > 1 ? `×${s.glimpseAssist}` : 'Off'}`,
            (s) => ({ glimpseAssist: cycle<number>(ASSISTS.glimpseMultipliers, s.glimpseAssist) }),
          ),
          this.toggle(
            (s) => `Safe route: ${s.showSafeRoute ? 'On' : 'Off'}`,
            (s) => ({ showSafeRoute: !s.showSafeRoute }),
          ),
        ];
      case 'data':
        return [
          {
            label: 'Export save',
            variant: 'primary',
            onPress: () => {
              const store = getStore();
              const bundle = store.exportActive();
              if (bundle !== null) void exportDialog(bundle, store.activeProfile?.name ?? '');
            },
          },
          {
            label: 'Reset all data',
            onPress: () => {
              void this.resetAll();
            },
          },
        ];
    }
  }

  private async resetAll(): Promise<void> {
    const store = getStore();
    const names = store.profiles.map((p) => p.name).join(', ');
    const step = await choiceDialog(
      'Reset all data?',
      `This erases every profile on this device (${names}). It cannot be undone, so export anything you want to keep first.`,
      [
        { label: 'Export current profile first', value: 'export', variant: 'primary' },
        { label: 'Continue without exporting', value: 'skip' },
      ] as const,
    );
    if (step === null) return;
    if (step === 'export') {
      const bundle = store.exportActive();
      if (bundle !== null) await exportDialog(bundle, store.activeProfile?.name ?? '');
    }
    const sure = await confirmDialog(
      'Erase everything?',
      'All profiles, progress and settings on this device will be deleted.',
      'Erase all data',
      true,
    );
    if (!sure) return;
    store.resetAll();
    this.go(SCENES.profilePicker, { firstRun: true });
  }
}
