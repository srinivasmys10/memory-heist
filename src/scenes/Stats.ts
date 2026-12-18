import type * as Phaser from 'phaser';
import { SCENES, TYPE } from '../config/constants';
import { MAX_TIER, METRICS } from '../config/tiers';
import { achievementsFor } from '../logic/achievements';
import { dailyTrend, heistTrend, type TrendPoint } from '../logic/metrics';
import { formatScore } from '../logic/scoring';
import { getStore } from '../storage/store';
import { Button, attachMenuNav } from '../ui/Button';
import { LineChart, type ChartSeries } from '../ui/Chart';
import { computeStatsLayout } from '../ui/layout';
import { BaseScene } from './BaseScene';

type Range = 'days' | 'heists';
type View = 'charts' | 'bests' | 'achievements' | 'daily';

function duration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return h > 0 ? `${h}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
}

/** 'YYYY-MM-DD' -> 'Dec 11' (the key is already a calendar day; format it as such). */
function shortDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return key;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

const stars = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);

/**
 * Stats: memory accuracy and decision speed over the last 14 days (or the last 20 heists),
 * personal bests per tier, total play time and the Daily Heist streak.
 */
export class StatsScene extends BaseScene {
  private range: Range = 'days';
  private view: View = 'charts';
  private backdrop!: Phaser.GameObjects.Graphics;
  private title!: Phaser.GameObjects.Text;
  private summary!: Phaser.GameObjects.Text;
  private accuracy!: LineChart;
  private speed!: LineChart;
  private bestsLeft!: Phaser.GameObjects.Text;
  private bestsRight!: Phaser.GameObjects.Text;
  private buttons: Button[] = [];
  private lastWidth = 0;
  private lastHeight = 0;

  constructor() {
    super(SCENES.stats);
  }

  protected override build(): void {
    const p = this.palette;
    this.range = 'days';
    this.view = 'charts';
    this.backdrop = this.add.graphics();
    const profile = getStore().activeProfile;
    this.title = this.makeText(`Stats · ${profile?.name ?? ''}`, TYPE.heading, p.amber, true);
    this.summary = this.makeText(this.summaryText(), TYPE.body, p.text).setLineSpacing(4);
    this.accuracy = new LineChart(this, p);
    this.speed = new LineChart(this, p);
    this.bestsLeft = this.makeText('', TYPE.body, p.text).setLineSpacing(6);
    this.bestsRight = this.makeText('', TYPE.body, p.text).setLineSpacing(6);
    this.buttons = [
      new Button(this, {
        label: 'Show last 20 heists',
        palette: p,
        onPress: (b) => {
          this.range = this.range === 'days' ? 'heists' : 'days';
          b.setLabel(
            this.range === 'days'
              ? `Show last ${METRICS.trendHeists} heists`
              : `Show last ${METRICS.trendDays} days`,
          );
          this.applyData();
        },
      }),
      new Button(this, {
        label: this.viewLabel(),
        palette: p,
        onPress: (b) => {
          this.view =
            this.view === 'charts'
              ? 'bests'
              : this.view === 'bests'
                ? 'achievements'
                : this.view === 'achievements'
                  ? 'daily'
                  : 'charts';
          b.setLabel(this.viewLabel());
          this.layout(this.lastWidth, this.lastHeight);
        },
      }),
      new Button(this, {
        label: 'Back',
        palette: p,
        onPress: () => {
          this.go(SCENES.title);
        },
      }),
    ];
    attachMenuNav(this, this.buttons, () => {
      this.go(SCENES.title);
    });
    this.applyData();
  }

  private summaryText(): string {
    const p = getStore().activeProfile;
    if (p === null) return 'No profile yet.';
    const escapes = p.history.filter((r) => r.outcome === 'escaped').length;
    return [
      `Heists ${p.heistsPlayed} · escapes ${escapes} of the last ${p.history.length} · play time ${duration(p.totalPlayMs)}`,
      `Daily streak ${p.daily.streak} (best ${p.daily.bestStreak}) · Peek charges ${p.peekCharges} · Tier ${p.currentTier}`,
    ].join('\n');
  }

  private points(): TrendPoint[] {
    const history = getStore().recentResults();
    return this.range === 'days'
      ? dailyTrend(history, Date.now(), METRICS.trendDays)
      : heistTrend(history, METRICS.trendHeists);
  }

  private applyData(): void {
    const pts = this.points();
    const p = this.palette;
    const n = pts.length;
    const label = (i: number): string => {
      const pt = pts[i];
      if (pt === undefined) return '';
      return this.range === 'days' ? (i === n - 1 ? 'Today' : shortDay(pt.key)) : `#${i + 1}`;
    };
    const xLabels: [string, string, string] = [
      label(0),
      label(Math.floor((n - 1) / 2)),
      label(n - 1),
    ];
    const empty =
      this.range === 'days'
        ? 'No heists in the last 14 days yet.'
        : 'Play a few heists to see your trend.';
    const accuracy: ChartSeries = {
      title: 'Memory accuracy (higher is better)',
      values: pts.map((pt) => pt.accuracy),
      xLabels,
      yMin: 0,
      yMax: 1,
      yTicks: [0, 0.5, 1],
      format: (v) => `${Math.round(v * 100)}%`,
      color: p.amber,
      marker: 'circle',
      dashed: false,
      empty,
    };
    const decisions = pts.map((pt) => pt.decisionMs);
    const top = Math.max(1000, ...decisions.filter((d): d is number => d !== null));
    const yMax = Math.ceil(top / 500) * 500;
    const speed: ChartSeries = {
      title: 'Time per decision (lower is quicker)',
      values: decisions,
      xLabels,
      yMin: 0,
      yMax,
      yTicks: [0, yMax / 2, yMax],
      format: (v) => `${(v / 1000).toFixed(1)}s`,
      color: p.cyan,
      marker: 'square',
      dashed: true,
      empty,
    };
    this.accuracy.setSeries(accuracy);
    this.speed.setSeries(speed);
  }

  private bestsLines(): string[] {
    const store = getStore();
    const profile = store.activeProfile;
    if (profile === null) return [];
    const upTo = Math.min(
      MAX_TIER,
      Math.max(profile.unlockedTier, ...Object.keys(profile.bests).map(Number)),
    );
    const lines: string[] = [];
    for (let tier = 1; tier <= upTo; tier++) {
      const b = store.best(tier);
      lines.push(
        b === null
          ? `Tier ${tier}: –`
          : `Tier ${tier}: ${formatScore(b.score)} ${stars(b.stars)}${b.accuracy === null ? '' : ` · ${Math.round(b.accuracy * 100)}%`}`,
      );
    }
    return lines;
  }

  /** Label of the view-cycle button: what pressing it will show next. */
  private viewLabel(): string {
    switch (this.view) {
      case 'charts':
        return 'Personal bests';
      case 'bests':
        return 'Achievements';
      case 'achievements':
        return 'Daily';
      case 'daily':
        return 'Charts';
    }
  }

  private dailyLines(): string[] {
    const store = getStore();
    const profile = store.activeProfile;
    if (profile === null) return [];
    return profile.daily.entries
      .slice(-20)
      .map(
        (e) =>
          `${shortDay(e.day)} · ${'★'.repeat(e.stars)}${e.outcome === 'escaped' ? ' ✓' : ''} ${formatScore(e.score)}`,
      );
  }

  private achievementLines(): string[] {
    const store = getStore();
    const profile = store.activeProfile;
    if (profile === null) return [];
    return achievementsFor(profile).map(
      (a) => `${a.unlocked ? '✓' : '·'} ${a.label} (${a.detail})`,
    );
  }

  protected override layout(width: number, height: number): void {
    this.lastWidth = width;
    this.lastHeight = height;
    const p = this.palette;
    this.backdrop.clear();
    this.backdrop.fillStyle(p.ink, 1).fillRect(0, 0, width, height);
    this.backdrop
      .fillGradientStyle(p.skyTop, p.skyTop, p.ink, p.ink, 1)
      .fillRect(0, 0, width, height);

    const probe = computeStatsLayout(width, height, this.insets, 0, this.buttons.length);
    this.title.setWordWrapWidth(probe.text.width, true);
    this.summary.setWordWrapWidth(probe.text.width, true);
    const l = computeStatsLayout(
      width,
      height,
      this.insets,
      this.title.height + 6 + this.summary.height,
      this.buttons.length,
    );
    this.title.setPosition(l.text.x, l.text.y);
    this.summary.setPosition(l.text.x, l.text.y + this.title.height + 6);
    this.buttons.forEach((b, i) => {
      const r = l.buttons[i];
      if (r !== undefined) b.setRect(r);
    });

    const charts = this.view === 'charts';
    this.accuracy.setVisible(charts);
    this.speed.setVisible(charts);
    this.accuracy.layout(l.charts[0]);
    this.speed.layout(l.charts[1]);
    const lines =
      this.view === 'achievements'
        ? this.achievementLines()
        : this.view === 'daily'
          ? this.dailyLines()
          : this.bestsLines();
    const panel = l.panel;
    const lineHeight = 26;
    const twoColumns = lines.length * lineHeight > panel.height && panel.width >= 360;
    const half = twoColumns ? Math.ceil(lines.length / 2) : lines.length;
    const header =
      this.view === 'achievements'
        ? 'Achievements'
        : this.view === 'daily'
          ? 'Daily Heist'
          : 'Personal bests (extended-glimpse runs excluded)';
    const colWidth = twoColumns ? Math.floor((panel.width - 16) / 2) : panel.width;
    this.bestsLeft
      .setText([header, ...lines.slice(0, half)].join('\n'))
      .setWordWrapWidth(colWidth, true)
      .setPosition(panel.x, panel.y)
      .setVisible(!charts);
    this.bestsRight
      .setText(['', ...lines.slice(half)].join('\n'))
      .setWordWrapWidth(colWidth, true)
      .setPosition(panel.x + colWidth + 16, panel.y)
      .setVisible(!charts && twoColumns);
  }
}
