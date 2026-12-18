import type * as Phaser from 'phaser';
import { FOG, SCENES, TYPE } from '../config/constants';
import { HEIST_RULES, tierConfig } from '../config/tiers';
import { TIER_REASON_TEXT, type TierReason } from '../logic/adaptive';
import { appBus } from '../logic/events';
import { heistLinkUrl } from '../logic/links';
import { GuardView } from '../entities/GuardView';
import { HazardView } from '../entities/HazardView';
import { RoomView } from '../entities/RoomView';
import type { Vec } from '../logic/grid';
import { hasHeatHazards } from '../logic/hazards';
import type { HeistMetrics } from '../logic/metrics';
import { evaluateRun, formatScore, type HeistRecord, type Score } from '../logic/scoring';
import { Simulation, isSimSnapshot, type RunSummary } from '../logic/simulation';
import { Button, attachMenuNav } from '../ui/Button';
import { copyDialog, copyToClipboard } from '../ui/Dialog';
import { pixelRatio } from '../ui/display';
import { computeResultLayout, snapBoard, type BoardMetrics, type Rect } from '../ui/layout';
import { heistPool } from '../workers/heistPool';
import { BaseScene } from './BaseScene';
import { readMode, readOverrides, type HeistOverrides } from './heistData';

const secs = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;
const pct = (v: number | null): string => (v === null ? '–' : `${Math.round(v * 100)}%`);
const signed = (n: number): string =>
  n === 0 ? '0' : n > 0 ? `+${formatScore(n)}` : `−${formatScore(-n)}`;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const STAR_SIZE = 26;
const STAR_GAP = 8;
const TEXT_GAP = 6;
const DETAIL_COLUMN_MIN = 170;

interface Report {
  readonly sim: Simulation;
  readonly summary: RunSummary;
  readonly metrics: HeistMetrics;
  readonly score: Score;
  readonly record: HeistRecord;
  readonly newBest: boolean;
  readonly previousAccuracy: number | null;
  readonly dailyScored: boolean;
  readonly tierFrom: number;
  readonly tierTo: number;
  readonly tierReason: TierReason;
  readonly peeksEarned: number;
}

const REASONS: readonly TierReason[] = [
  'clean-run',
  'struggling',
  'top',
  'bottom',
  'steady',
  'warming-up',
];

type View = 'reveal' | 'details';

function heading(r: Report | null): string {
  switch (r?.summary.outcome) {
    case 'escaped':
      return r.summary.heat === 0 ? 'Clean getaway!' : 'Escaped!';
    case 'timeout':
      return 'Out of time';
    case 'caught':
      return "Caught: here's what you missed";
    default:
      return 'Heist over';
  }
}

/** Five-point star outline around (cx, cy). Allocated only on layout. */
function starPoints(cx: number, cy: number, outer: number): { x: number; y: number }[] {
  const inner = outer * 0.45;
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return points;
}

/**
 * Result screen. The Game scene hands over only the run's snapshot; this scene rebuilds the run
 * deterministically, computes metrics and score, records the result, and shows:
 *   - Reveal: the lit room replaying tick by tick, your path (solid) against the safest route
 *     (dashed) with a ring marking where the safe route was on each tick, the guard routes and
 *     guards, and ✕ where Heat was gained.
 *   - Details: the score breakdown and the memory, decision and focus metrics.
 */
export class ResultScene extends BaseScene {
  private report: Report | null = null;
  private mode: ReturnType<typeof readMode> = 'new';
  private view: View = 'reveal';
  private backdrop!: Phaser.GameObjects.Graphics;
  private title!: Phaser.GameObjects.Text;
  private stars!: Phaser.GameObjects.Graphics;
  private summaryText!: Phaser.GameObjects.Text;
  private detailLeft!: Phaser.GameObjects.Text;
  private detailRight!: Phaser.GameObjects.Text;
  private twoColumns = false;
  private buttons: Button[] = [];
  private room: RoomView | null = null;
  private hazards: HazardView | null = null;
  private guards: GuardView | null = null;
  private route: Phaser.GameObjects.Graphics | null = null;
  private trail: Phaser.GameObjects.Graphics | null = null;
  private board: BoardMetrics | null = null;
  private lastWidth = 0;
  private lastHeight = 0;
  private overrides: HeistOverrides = { noGuards: false, noPeek: false, fastTimer: false };
  private replayTick = 0;
  private endTick = 0;
  private hold = 0;
  private replayTimer: Phaser.Time.TimerEvent | null = null;
  private replayTickMs = 0;
  private replaySpeedIndex = 1;
  private replayPlaying = true;
  private replayLoop = true;

  constructor() {
    super(SCENES.result);
  }

  protected override build(data: object): void {
    this.mode = readMode(data);
    this.overrides = readOverrides(data);
    this.view = 'reveal';
    this.report = this.analyse(data);
    const r = this.report;
    const p = this.palette;

    this.backdrop = this.add.graphics();
    this.room = null;
    this.hazards = null;
    this.guards = null;
    this.route = null;
    this.trail = null;
    if (r !== null) {
      this.room = new RoomView(this, r.sim.heist.grid, p);
      this.hazards = new HazardView(this, r.sim.hazards, p);
      this.hazards.setGlyphsVisible(false);
      this.guards = new GuardView(this, r.sim.hazards, p);
      this.route = this.add.graphics();
      this.trail = this.add.graphics();
      this.endTick = Math.max(r.sim.state.tick, r.sim.heist.optimal.ticks);
    }
    this.title = this.makeText(heading(r), TYPE.heading, p.amber, true);
    this.stars = this.add.graphics();
    this.summaryText = this.makeText(
      this.summaryLines().join('\n'),
      TYPE.body,
      p.text,
    ).setLineSpacing(4);
    appBus.emit('a11y:announce', {
      message: `${heading(r)}. ${this.summaryLines().slice(0, 3).join('. ')}`,
    });
    this.detailLeft = this.makeText('', TYPE.body, p.text).setLineSpacing(4);
    this.detailRight = this.makeText('', TYPE.body, p.text).setLineSpacing(4);

    const actions: { label: string; run: (b: Button) => void; primary?: boolean }[] = [];
    if (r !== null) {
      const s = r.summary;
      actions.push({
        label: 'Next heist',
        primary: true,
        run: () => {
          this.go(SCENES.briefing, { mode: 'continue' });
        },
      });
      actions.push({
        label: 'Replay',
        run: () => {
          this.go(SCENES.game, {
            mode: this.mode === 'daily' ? 'daily' : 'new',
            seed: s.seed,
            tier: s.tier,
            overrides: this.overrides,
          });
        },
      });
      actions.push({
        label: 'Copy link',
        run: () => {
          void this.copyLink();
        },
      });
      actions.push({
        label: 'Details',
        run: (button) => {
          this.view = this.view === 'reveal' ? 'details' : 'reveal';
          button.setLabel(this.view === 'reveal' ? 'Details' : 'Reveal');
          this.layout(this.lastWidth, this.lastHeight);
        },
      });
      if (!this.reducedMotion) {
        actions.push({
          label: 'Step',
          run: () => {
            this.stepOnce();
          },
        });
        actions.push({
          label: `Speed ×${this.replaySpeed()}`,
          run: (button) => {
            this.cycleReplaySpeed();
            button.setLabel(`Speed ×${this.replaySpeed()}`);
          },
        });
        actions.push({
          label: 'Loop: On',
          run: (button) => {
            this.replayLoop = !this.replayLoop;
            button.setLabel(this.replayLoop ? 'Loop: On' : 'Loop: Off');
          },
        });
      }
    }
    actions.push({
      label: 'Home',
      run: () => {
        this.go(SCENES.title);
      },
    });
    this.buttons = actions.map(
      (a) =>
        new Button(this, {
          label: a.label,
          variant: a.primary === true ? 'primary' : 'secondary',
          onPress: a.run,
          palette: p,
        }),
    );
    attachMenuNav(this, this.buttons, () => {
      this.go(SCENES.title);
    });

    // Replay: step through the ticks, hold on the end, loop. Static end state under reduced motion.
    this.replayTick = this.reducedMotion ? this.endTick : 0;
    this.hold = 0;
    this.replayTimer = null;
    this.replayTickMs = 0;
    this.replaySpeedIndex = 1;
    this.replayPlaying = true;
    this.replayLoop = true;
    if (r !== null && !this.reducedMotion && this.endTick > 0) {
      this.replayTickMs = Math.max(
        FOG.replayMinTickMs,
        Math.min(r.sim.heist.config.tickMs, FOG.replayTargetMs / this.endTick),
      );
      this.startReplayTimer();
    }
  }

  private replaySpeed(): number {
    return [0.5, 1, 2, 4][this.replaySpeedIndex] ?? 1;
  }

  private startReplayTimer(): void {
    this.replayTimer?.remove(false);
    this.replayTimer = null;
    if (this.reducedMotion || this.endTick <= 0 || !this.replayPlaying) return;
    this.replayTimer = this.time.addEvent({
      delay: Math.max(16, Math.round(this.replayTickMs / this.replaySpeed())),
      loop: true,
      callback: this.stepReplay,
    });
  }

  private cycleReplaySpeed(): void {
    this.replaySpeedIndex = (this.replaySpeedIndex + 1) % 4;
    this.replayPlaying = true;
    this.startReplayTimer();
  }

  /** Q4: manual single-tick step; pauses the automatic replay until Speed is pressed again. */
  private stepOnce(): void {
    if (this.view !== 'reveal' || this.endTick <= 0) return;
    this.replayPlaying = false;
    this.replayTimer?.remove(false);
    this.replayTimer = null;
    this.hold = 0;
    this.replayTick = this.replayTick >= this.endTick ? 0 : this.replayTick + 1;
    this.drawReplay();
  }

  /** Rebuild, measure and score the run (already recorded by the Game scene). */
  private analyse(data: object): Report | null {
    const field = (key: string): unknown =>
      key in data ? (data as Record<string, unknown>)[key] : undefined;
    const replay = field('replay');
    if (!isSimSnapshot(replay)) return null;
    let sim: Simulation;
    try {
      sim = Simulation.restore(replay, heistPool().peek(replay.seed, replay.tier) ?? undefined);
    } catch {
      return null;
    }
    const { summary, metrics, score, record } = evaluateRun(sim, this.mode, Date.now());
    const prev = field('previousAccuracy');
    const num = (key: string, fallback: number): number => {
      const v = field(key);
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    };
    const reason = REASONS.find((x) => x === field('tierReason')) ?? 'steady';
    return {
      sim,
      summary,
      metrics,
      score,
      record,
      newBest: field('newBest') === true,
      previousAccuracy: typeof prev === 'number' ? prev : null,
      dailyScored: field('dailyScored') === true,
      tierFrom: num('tierFrom', summary.tier),
      tierTo: num('tierTo', summary.tier),
      tierReason: reason,
      peeksEarned: num('peeksEarned', 0),
    };
  }

  private summaryLines(): string[] {
    const r = this.report;
    if (r === null) return ['No result to show.'];
    const s = r.summary;
    const m = r.metrics;
    const best = r.newBest ? ' · new best!' : '';
    const assisted = r.record.assisted ? ' · assisted / overrides (not a best)' : '';
    const heat = hasHeatHazards(r.sim.heist.hazards)
      ? ` · Heat ${s.heat}/${HEIST_RULES.maxHeat}`
      : '';
    const last = r.previousAccuracy;
    const vsLast = last === null ? '' : ` (last heist ${pct(last)})`;
    const daily =
      r.record.mode === 'daily'
        ? r.dailyScored
          ? ' · today’s Daily score'
          : ' · Daily practice run'
        : '';
    return [
      `Score ${formatScore(r.score.total)} · ${r.score.stars}/3 stars${best}`,
      `${tierConfig(s.tier).label} · seed ${s.seed}${assisted}${daily}`,
      `Time ${secs(s.executeUsedMs)} of ${secs(s.executeLimitMs)} · Loot ${s.lootCollected}/${s.lootTotal}${heat}`,
      `Memory ${pct(m.accuracy)}${vsLast} · ${plural(m.bumps, 'bump')}${s.peeksUsed > 0 ? ` · ${plural(s.peeksUsed, 'peek')}` : ''}`,
      this.tierLine(r),
      'Solid: your path. Dashed: safest route; its ring shows where it was each tick.',
    ];
  }

  private tierLine(r: Report): string {
    const earned = r.peeksEarned > 0 ? ` · +${plural(r.peeksEarned, 'Peek charge')}` : '';
    if (r.tierTo > r.tierFrom)
      return `Continue: up to Tier ${r.tierTo}, ${TIER_REASON_TEXT[r.tierReason]}${earned}`;
    if (r.tierTo < r.tierFrom)
      return `Continue: Tier ${r.tierTo}, ${TIER_REASON_TEXT[r.tierReason]}${earned}`;
    return `Continue: Tier ${r.tierTo} (${TIER_REASON_TEXT[r.tierReason]})${earned}`;
  }

  private async copyLink(): Promise<void> {
    const r = this.report;
    if (r === null) return;
    const url = heistLinkUrl(window.location.href, { seed: r.summary.seed, tier: r.summary.tier });
    if (await copyToClipboard(url)) {
      appBus.emit('ui:toast', {
        message: 'Heist link copied. Anyone who opens it gets this exact room.',
      });
    } else {
      await copyDialog('Heist link', 'Share this link: it opens this exact heist.', url);
    }
  }

  private detailColumns(): [string[], string[]] {
    const r = this.report;
    if (r === null) return [[], []];
    const p = r.score.parts;
    const m = r.metrics;
    const s = r.summary;
    const speedNote = r.score.speedEligible ? '' : ' (Heat-free escapes only)';
    const left = [
      'Score breakdown',
      `Escape ${signed(p.completion)}`,
      `Loot ${signed(p.loot)}`,
      `Speed ${signed(p.speed)}${speedNote}`,
      `Ready early ${signed(p.ready)}${r.score.speedEligible ? '' : speedNote}`,
      `Bumps ${signed(-p.bumpPenalty)}`,
      `Heat ${signed(-p.heatPenalty)}`,
      `Total ${formatScore(r.score.total)} of ${formatScore(r.score.max)}`,
    ];
    const minutes =
      m.accuracyByMinute.length > 1
        ? [`Per minute ${m.accuracyByMinute.map(pct).join(' · ')}`]
        : [];
    const right = [
      'Memory and focus',
      `Accuracy ${pct(m.accuracy)}: ${plural(m.bumps, 'bump')}, ${plural(m.laserHits, 'laser hit')}`,
      `Route +${m.extraMoves} moves, ${m.deviationAvg.toFixed(1)} tiles off on average`,
      `Decisions: median ${m.medianDecisionMs === null ? '–' : secs(m.medianDecisionMs)}`,
      `First move ${m.firstMoveMs === null ? '–' : secs(m.firstMoveMs)} · idle ${secs(m.idleMs)}`,
      `Focus: first half ${pct(m.focus[0])}, second half ${pct(m.focus[1])}`,
      ...minutes,
      `Glimpse ${secs(s.glimpseUsedMs)} of ${secs(s.glimpseMs)} (${Math.round(m.earlyReadyRatio * 100)}% early)`,
    ];
    if (m.guardSpots > 0) right.push(`Spotted by guards ${plural(m.guardSpots, 'time')}`);
    if (s.peeksUsed > 0) right.push(`Peeks used ${s.peeksUsed}`);
    return [left, right];
  }

  private readonly stepReplay = (): void => {
    if (this.view !== 'reveal') return;
    if (this.replayTick >= this.endTick) {
      if (!this.replayLoop) {
        this.replayPlaying = false;
        this.replayTimer?.remove(false);
        this.replayTimer = null;
        return;
      }
      this.hold++;
      if (this.hold < FOG.replayHoldTicks) return;
      this.hold = 0;
      this.replayTick = 0;
    } else {
      this.replayTick++;
    }
    this.drawReplay();
  };

  protected override layout(width: number, height: number): void {
    this.lastWidth = width;
    this.lastHeight = height;
    const p = this.palette;
    this.backdrop.clear();
    this.backdrop.fillStyle(p.ink, 1).fillRect(0, 0, width, height);
    this.backdrop
      .fillGradientStyle(p.skyTop, p.skyTop, p.ink, p.ink, 1)
      .fillRect(0, 0, width, height);

    const r = this.report;
    const count = this.buttons.length;
    const probe = computeResultLayout(width, height, this.insets, 0, count, r !== null);
    this.title.setWordWrapWidth(probe.text.width, true);
    this.summaryText.setWordWrapWidth(probe.text.width, true);
    const starRow = r === null ? 0 : STAR_SIZE + TEXT_GAP;
    const textHeight = this.title.height + TEXT_GAP + starRow + this.summaryText.height;
    const l = computeResultLayout(width, height, this.insets, textHeight, count, r !== null);
    this.title.setPosition(l.text.x, l.text.y);
    const starsY = l.text.y + this.title.height + TEXT_GAP;
    this.drawStars(l.text.x, starsY);
    this.summaryText.setPosition(l.text.x, starsY + starRow);
    this.buttons.forEach((b, i) => {
      const rect = l.buttons[i];
      if (rect !== undefined) b.setRect(rect);
    });

    if (r === null || l.panel === null || l.board === null || this.room === null) return;
    const m = snapBoard(l.board, r.sim.heist.grid.width, pixelRatio());
    this.board = m;
    this.room.layout(m);
    this.hazards?.layout(m);
    this.guards?.layout(m);
    this.drawRoute();
    this.drawReplay();
    this.layoutDetails(l.panel);
    this.applyViewMode();
  }

  private applyViewMode(): void {
    const reveal = this.view === 'reveal';
    this.room?.setVisible(reveal);
    this.hazards?.setVisible(reveal);
    this.guards?.setVisible(reveal);
    this.route?.setVisible(reveal);
    this.trail?.setVisible(reveal);
    this.detailLeft.setVisible(!reveal);
    this.detailRight.setVisible(!reveal && this.twoColumns);
  }

  private layoutDetails(panel: Rect): void {
    const [left, right] = this.detailColumns();
    const gap = 16;
    this.twoColumns = panel.width >= DETAIL_COLUMN_MIN * 2 + gap;
    if (this.twoColumns) {
      const col = Math.floor((panel.width - gap) / 2);
      this.detailLeft
        .setText(left.join('\n'))
        .setWordWrapWidth(col, true)
        .setPosition(panel.x, panel.y);
      this.detailRight
        .setText(right.join('\n'))
        .setWordWrapWidth(col, true)
        .setPosition(panel.x + col + gap, panel.y);
    } else {
      this.detailLeft
        .setText([...left, '', ...right].join('\n'))
        .setWordWrapWidth(panel.width, true)
        .setPosition(panel.x, panel.y);
      this.detailRight.setText('');
    }
  }

  private drawStars(x: number, y: number): void {
    const g = this.stars;
    g.clear();
    const r = this.report;
    if (r === null) return;
    const p = this.palette;
    for (let i = 0; i < 3; i++) {
      const points = starPoints(
        x + STAR_SIZE / 2 + i * (STAR_SIZE + STAR_GAP),
        y + STAR_SIZE / 2,
        STAR_SIZE / 2,
      );
      // Earned = filled, not earned = outline: shape, not colour alone.
      if (i < r.score.stars) g.fillStyle(p.star, 1).fillPoints(points, true);
      else g.lineStyle(2, p.starEmpty, 1).strokePoints(points, true, true);
    }
  }

  private center(v: Vec, offset = 0): { x: number; y: number } {
    const m = this.board;
    if (m === null) return { x: 0, y: 0 };
    return { x: m.x + (v.x + 0.5 + offset) * m.tile, y: m.y + (v.y + 0.5 + offset) * m.tile };
  }

  /** Static: the safest route as a dashed line, offset slightly so it stays visible under yours. */
  private drawRoute(): void {
    const g = this.route;
    const m = this.board;
    const r = this.report;
    if (g === null || m === null || r === null) return;
    g.clear();
    const path = r.sim.heist.optimal.path;
    const dash = m.tile * 0.18;
    const gap = m.tile * 0.14;
    g.lineStyle(Math.max(2, m.tile * 0.07), this.palette.optimal, 0.95);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      if (a === undefined || b === undefined) continue;
      if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1) continue; // waits and vent jumps
      const pa = this.center(a, 0.14);
      const pb = this.center(b, 0.14);
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      const ux = (pb.x - pa.x) / len;
      const uy = (pb.y - pa.y) / len;
      for (let d = 0; d < len; d += dash + gap) {
        const e = Math.min(len, d + dash);
        g.lineBetween(pa.x + ux * d, pa.y + uy * d, pa.x + ux * e, pa.y + uy * e);
      }
    }
  }

  private drawReplay(): void {
    const r = this.report;
    const m = this.board;
    const g = this.trail;
    if (r === null || m === null || g === null) return;
    const sim = r.sim;
    const k = this.replayTick;
    let plateMask = 0;
    let lastIndex = -1;
    const trail = sim.trail;
    for (let i = 0; i < trail.length; i++) {
      const point = trail[i];
      if (point === undefined || point.tick > k) break;
      lastIndex = i;
      const plate = sim.hazards.plateIndex(point.pos.x, point.pos.y);
      if (plate >= 0) plateMask |= 1 << plate;
    }
    this.hazards?.setState(k, plateMask);
    this.guards?.setTick(k);

    const p = this.palette;
    g.clear();
    // Your path: solid.
    g.lineStyle(Math.max(2, m.tile * 0.1), p.trail, 0.95);
    for (let i = 1; i <= lastIndex; i++) {
      const a = trail[i - 1]?.pos;
      const b = trail[i]?.pos;
      if (a === undefined || b === undefined || Math.abs(a.x - b.x) + Math.abs(a.y - b.y) !== 1)
        continue;
      const pa = this.center(a);
      const pb = this.center(b);
      g.lineBetween(pa.x, pa.y, pb.x, pb.y);
    }
    // Heat: ✕ marks.
    const s = m.tile * 0.2;
    g.lineStyle(Math.max(2, m.tile * 0.09), p.heat, 1);
    for (const h of sim.heatLog) {
      if (h.tick > k) continue;
      const q = this.center(h.at);
      g.lineBetween(q.x - s, q.y - s, q.x + s, q.y + s);
      g.lineBetween(q.x - s, q.y + s, q.x + s, q.y - s);
    }
    // Where the safe route was on this tick: a hollow ring.
    const route = sim.heist.optimal.path;
    const ghost = route[Math.min(k, route.length - 1)];
    if (ghost !== undefined) {
      const q = this.center(ghost, 0.14);
      g.lineStyle(Math.max(2, m.tile * 0.07), p.optimal, 1).strokeCircle(q.x, q.y, m.tile * 0.22);
    }
    // You: a filled disc.
    const you = trail[Math.max(0, lastIndex)]?.pos;
    if (you !== undefined) {
      const q = this.center(you);
      g.fillStyle(p.player, 1).fillCircle(q.x, q.y, m.tile * 0.24);
      g.lineStyle(Math.max(1.5, m.tile * 0.05), p.playerEdge, 1).strokeCircle(
        q.x,
        q.y,
        m.tile * 0.24,
      );
    }
  }
}
