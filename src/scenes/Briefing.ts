import { SCENES, type HeistMode } from '../config/constants';
import { DAILY, HEIST_OVERRIDES, tierConfig } from '../config/tiers';
import { dailySeed, utcDayKey } from '../logic/daily';
import { formatScore } from '../logic/scoring';
import { getSettings, getStore } from '../storage/store';
import { heistPool } from '../workers/heistPool';
import { seedDialog } from '../ui/Dialog';
import { StubScene, type StubAction } from './BaseScene';
import { randomSeed, readMode, readSeed, readTier } from './heistData';

/** Development builds unlock every tier so the whole game can be tried. */
const UNLOCK_ALL = import.meta.env.DEV;

/** Tier picked for "New Heist" this session (starts at the profile's current tier). */
let chosenTier: number | null = null;

const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);

export class BriefingScene extends StubScene {
  private mode: HeistMode = 'new';
  /** Set for a shared link or a replay: this exact heist, any tier. */
  private fixed: { seed: string; tier: number } | null = null;
  /** The heist being prepared in the background while the player reads. */
  private seed = '';
  private preparing: Promise<unknown> = Promise.resolve();
  private starting = false;
  /** Set when the seed was chosen via the Custom seed dialog. */
  private customSeed = false;
  /** G5: per-run difficulty overrides (new heists only). */
  private noGuards = false;
  private noPeek = false;
  private fastTimer = false;

  constructor() {
    super(SCENES.briefing, { heading: 'Heist briefing', blurb: '', milestone: '' });
  }

  private get tier(): number {
    const store = getStore();
    if (this.fixed !== null) return this.fixed.tier;
    if (this.mode === 'daily') return DAILY.tier;
    if (this.mode === 'continue') return store.currentTier;
    return Math.min(chosenTier ?? store.currentTier, store.unlockedTier(UNLOCK_ALL));
  }

  protected override headingFor(data: object): string {
    this.mode = readMode(data);
    this.noGuards = false;
    this.noPeek = false;
    this.fastTimer = false;
    const seed = readSeed(data);
    const tier = readTier(data);
    this.fixed = seed !== null && tier !== null ? { seed, tier } : null;
    if (this.fixed === null && tier !== null) chosenTier = tier;
    if (this.fixed !== null) return 'Shared heist';
    return this.mode === 'daily'
      ? 'Daily Heist'
      : this.mode === 'continue'
        ? 'Continue'
        : 'New heist';
  }

  protected override blurbFor(): string {
    this.starting = false;
    this.prepare();
    return this.describe();
  }

  /** Picks the seed now and builds the heist off the main thread (workers/heistPool.ts). */
  private prepare(): void {
    if (this.fixed !== null) this.seed = this.fixed.seed;
    else if (this.mode === 'daily') this.seed = dailySeed(new Date());
    else if (!this.customSeed) this.seed = randomSeed();
    // else: a custom seed from the Custom seed… dialog is kept.
    this.preparing = heistPool()
      .prepare(this.seed, this.tier)
      .catch(() => undefined); // The game screen handles a failure.
  }

  private describe(): string {
    const store = getStore();
    const tier = this.tier;
    const c = tierConfig(tier);
    const lines: string[] = [];
    if (this.fixed !== null)
      lines.push(
        `Seed ${this.fixed.seed} · ${c.label}: the same room for everyone with this link.`,
      );
    else if (this.mode === 'daily')
      lines.push(
        `${utcDayKey(new Date())} (UTC) · ${c.label} · the same heist for every player today.`,
      );
    else {
      lines.push(c.label);
      lines.push(`Seed ${this.seed}${this.customSeed ? ' (custom)' : ''}`);
    }
    lines.push(
      `Room ${c.gridSize}×${c.gridSize} · Loot ${c.lootCount} · Glimpse ${c.glimpseMs / 1000}s · Time ${c.executeMs / 1000}s`,
    );
    lines.push('Memorise the room, then grab all the loot and reach the exit in the dark.');
    const hazards = [
      c.guardCount > 0 ? `${c.guardCount} guard${c.guardCount > 1 ? 's' : ''}` : '',
      c.doorCount > 0 ? `${c.doorCount} timed door${c.doorCount > 1 ? 's' : ''}` : '',
      c.laserCount > 0 ? `${c.laserCount} laser${c.laserCount > 1 ? 's' : ''}` : '',
      c.plateCount > 0 ? 'a pressure plate' : '',
      c.ventPairs > 0 ? 'a vent' : '',
    ].filter((x) => x !== '');
    if (hazards.length > 0)
      lines.push(`Watch for: ${hazards.join(', ')}. Tick ${c.tickMs / 1000}s.`);
    if (this.noPeek) {
      lines.push('Peeks are off for this run.');
    } else if (c.peekCharges > 0) {
      const usable = Math.min(c.peekCharges, store.peekCharges);
      lines.push(
        `Peek (Q): up to ${c.peekCharges} this heist; you have ${store.peekCharges}${usable < c.peekCharges ? `, so ${usable} usable` : ''}.`,
      );
    }
    if (this.overridesActive()) {
      const active = [
        this.noGuards ? 'no guards' : '',
        this.noPeek ? 'no peeks' : '',
        this.fastTimer ? 'fast timer' : '',
      ].filter((x) => x !== '');
      lines.push(
        `Overrides on (${active.join(', ')}): results are flagged and don't count as bests.`,
      );
    }
    if (this.mode === 'daily' && this.fixed === null) {
      const today = store.todayDaily();
      lines.push(
        today === null
          ? 'Your first attempt today is the scored one. Good luck.'
          : `Today's score is in (${formatScore(today.score)} ${stars(today.stars)}). This run is practice.`,
      );
    }
    const assist = getSettings().glimpseAssist;
    if (assist > 1)
      lines.push(
        `Extended glimpse ×${assist} is on: results are flagged and don't count as bests.`,
      );
    const best = store.best(tier);
    if (this.fixed === null) {
      lines.push(
        best === null
          ? 'Personal best: none yet.'
          : `Personal best: ${formatScore(best.score)} ${stars(best.stars)}, memory ${best.accuracy === null ? '–' : `${Math.round(best.accuracy * 100)}%`}.`,
      );
    }
    return lines.join('\n');
  }

  private overridesActive(): boolean {
    return this.noGuards || this.noPeek || this.fastTimer;
  }

  private overrides() {
    return { noGuards: this.noGuards, noPeek: this.noPeek, fastTimer: this.fastTimer };
  }

  protected override actions(): StubAction[] {
    const mode = this.mode;
    const label =
      this.fixed !== null
        ? 'Start this heist'
        : mode === 'daily'
          ? 'Start Daily Heist'
          : 'Start heist';
    const start: StubAction = {
      label,
      variant: 'primary',
      onPress: (button) => {
        if (this.starting) return;
        this.starting = true;
        const go = (): void => {
          this.go(SCENES.game, {
            mode,
            seed: this.seed,
            tier: this.tier,
            overrides: this.overrides(),
          });
        };
        if (heistPool().peek(this.seed, this.tier) !== null) {
          go();
          return;
        }
        button.setLabel('Preparing…');
        void this.preparing.then(go);
      },
    };
    const unlocked = getStore().unlockedTier(UNLOCK_ALL);
    const list: StubAction[] = [start];
    if (mode === 'new' && this.fixed === null) {
      list.push({
        label: 'Custom seed…',
        onPress: () => {
          void seedDialog().then((result) => {
            if (result === null || this.starting) return;
            this.seed = result.seed;
            this.customSeed = true;
            this.prepare();
            this.setBlurb(this.describe());
          });
        },
      });
      const toggle = (
        label: (on: boolean) => string,
        get: () => boolean,
        set: (on: boolean) => void,
      ): StubAction => ({
        label: label(get()),
        onPress: (button) => {
          if (this.starting) return;
          set(!get());
          button.setLabel(label(get()));
          this.setBlurb(this.describe());
        },
      });
      list.push(
        toggle(
          (on) => `Guards: ${on ? 'Off' : 'On'}`,
          () => this.noGuards,
          (on) => {
            this.noGuards = on;
          },
        ),
        toggle(
          (on) => `Peeks: ${on ? 'Off' : 'On'}`,
          () => this.noPeek,
          (on) => {
            this.noPeek = on;
          },
        ),
        toggle(
          (on) => `Fast timer (×${HEIST_OVERRIDES.fastTimerScale}): ${on ? 'On' : 'Off'}`,
          () => this.fastTimer,
          (on) => {
            this.fastTimer = on;
          },
        ),
      );
    }
    if (mode !== 'new' || this.fixed !== null || unlocked <= 1) return list;
    const tierLabel = (): string => `Tier ${this.tier} of ${unlocked} unlocked (change)`;
    list.push({
      label: tierLabel(),
      onPress: (button) => {
        if (this.starting) return;
        chosenTier = (this.tier % unlocked) + 1;
        button.setLabel(tierLabel());
        this.prepare();
        this.setBlurb(this.describe());
      },
    });
    return list;
  }
}
