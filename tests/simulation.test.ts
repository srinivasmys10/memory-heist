import { describe, expect, it } from 'vitest';
import { HEIST_RULES } from '../src/config/tiers';
import { generateHeist, type Heist } from '../src/logic/generator';
import { DIRECTIONS, type Direction } from '../src/logic/grid';
import { mulberry32 } from '../src/logic/rng';
import { heistFromRows, makeGuard, playActions, tickTime, v } from './helpers';
import {
  Simulation,
  isRunSummary,
  isSimSnapshot,
  summarize,
  type SimEvent,
} from '../src/logic/simulation';

function optimalDirections(h: Heist): Direction[] {
  return h.optimal.actions.filter((a): a is Direction => a !== null);
}

/** Ready immediately, wait out blackout/planning, then return the execute start time. */
function toExecute(sim: Simulation): number {
  sim.apply({ t: 0, kind: 'ready' });
  sim.advance(HEIST_RULES.blackoutMs + sim.heist.config.planningMs);
  expect(sim.state.phase).toBe('execute');
  return sim.state.executeStartMs ?? 0;
}

function collect(sim: Simulation): SimEvent[] {
  const out: SimEvent[] = [];
  sim.drainEvents((e) => out.push(e));
  return out;
}

describe('phases and timer', () => {
  it('runs glimpse -> blackout -> planning -> execute on schedule', () => {
    const h = generateHeist('phase1', 1);
    const sim = new Simulation(h);
    const g = h.config.glimpseMs;
    expect(sim.state.phase).toBe('glimpse');
    sim.advance(g - 1);
    expect(sim.state.phase).toBe('glimpse');
    sim.advance(g);
    expect(sim.state.phase).toBe('blackout');
    expect(sim.state.glimpseUsedMs).toBe(g);
    sim.advance(g + HEIST_RULES.blackoutMs);
    expect(sim.state.phase).toBe('planning');
    sim.advance(g + HEIST_RULES.blackoutMs + h.config.planningMs);
    expect(sim.state.phase).toBe('execute');
    expect(sim.remainingMs).toBe(h.config.executeMs);
    const phases = collect(sim)
      .filter((e) => e.kind === 'phase')
      .map((e) => (e.kind === 'phase' ? e.phase : ''));
    expect(phases).toEqual(['blackout', 'planning', 'execute']);
  });

  it('"I\'m ready" ends the glimpse early and records glimpse use', () => {
    const sim = new Simulation(generateHeist('phase2', 1));
    sim.advance(3000);
    expect(sim.apply({ t: 3000, kind: 'ready' })).toBe(true);
    expect(sim.state.phase).toBe('blackout');
    expect(sim.state.glimpseUsedMs).toBe(3000);
    expect(sim.apply({ t: 3100, kind: 'ready' })).toBe(false); // ignored during blackout
  });

  it('applies the extended-glimpse multiplier', () => {
    const h = generateHeist('phase3', 2);
    expect(new Simulation(h, { glimpseMultiplier: 1.5 }).state.glimpseMs).toBe(
      Math.round(h.config.glimpseMs * 1.5),
    );
    expect(new Simulation(h, { glimpseMultiplier: 0.2 }).state.glimpseMs).toBe(h.config.glimpseMs);
  });

  it('ticks at the tier tick length during execute', () => {
    const h = generateHeist('ticks1', 3);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    collect(sim);
    sim.advance(start + h.config.tickMs * 10);
    expect(sim.state.tick).toBe(10);
    expect(collect(sim).filter((e) => e.kind === 'tick')).toHaveLength(10);
  });

  it('times out softly when the clock runs out', () => {
    const h = generateHeist('timeout', 1);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    sim.advance(start + h.config.executeMs + 5000);
    expect(sim.state.phase).toBe('ended');
    expect(sim.state.outcome).toBe('timeout');
    expect(sim.state.endMs).toBe(start + h.config.executeMs);
  });
});

describe('movement rules', () => {
  it('ignores moves before execute', () => {
    const sim = new Simulation(generateHeist('nomove', 1));
    for (const dir of DIRECTIONS) expect(sim.apply({ t: 100, kind: 'move', dir })).toBe(false);
    expect(sim.state.position).toEqual(sim.heist.start);
    expect(sim.log).toHaveLength(0);
  });

  it('ignores moves faster than the minimum interval', () => {
    const h = generateHeist('rate01', 1);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    const dirs = optimalDirections(h);
    const [first, second] = dirs;
    if (first === undefined || second === undefined) throw new Error('path too short');
    expect(sim.apply({ t: start, kind: 'move', dir: first })).toBe(true);
    expect(
      sim.apply({ t: start + HEIST_RULES.minMoveIntervalMs - 1, kind: 'move', dir: second }),
    ).toBe(false);
    expect(sim.apply({ t: start + HEIST_RULES.minMoveIntervalMs, kind: 'move', dir: second })).toBe(
      true,
    );
  });

  it('escapes with zero Heat by playing the solver route, on every tier', () => {
    for (let tier = 1; tier <= 12; tier++) {
      for (const seed of ['winner', 'win002', 'win003']) {
        const h = generateHeist(seed, tier);
        const sim = new Simulation(h);
        toExecute(sim);
        collect(sim);
        playActions(sim, h.optimal.actions);
        expect(sim.state.outcome).toBe('escaped');
        expect(sim.state.heat).toBe(0);
        expect(sim.state.lootCollected).toBe(h.loot.length);
        expect(sim.state.bumps).toBe(0);
        const events = collect(sim);
        expect(events.filter((e) => e.kind === 'loot')).toHaveLength(h.loot.length);
        expect(events.some((e) => e.kind === 'heat')).toBe(false);
        expect(events[events.length - 1]).toEqual({ kind: 'ended', outcome: 'escaped' });
      }
    }
  });

  it('keeps the exit locked until all loot is collected', () => {
    const h = generateHeist('locked', 1);
    // Add a second loot on the start tile: it is never stepped onto, so it stays uncollected.
    const sim = new Simulation({ ...h, loot: [...h.loot, h.start] });
    toExecute(sim);
    collect(sim);
    playActions(sim, h.optimal.actions);
    expect(sim.state.position).toEqual(h.exit);
    expect(sim.state.phase).toBe('execute');
    expect(collect(sim).some((e) => e.kind === 'exit-locked')).toBe(true);
  });

  it('a wall bump costs time, counts, and never moves the player', () => {
    const h = generateHeist('bumper', 1);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    collect(sim);
    const blocked = DIRECTIONS.find((dir) => {
      const probe = new Simulation(h);
      const s = toExecute(probe);
      probe.apply({ t: s, kind: 'move', dir });
      return probe.state.bumps === 1;
    });
    if (blocked === undefined) throw new Error('start has no wall next to it');
    sim.apply({ t: start, kind: 'move', dir: blocked });
    expect(sim.state.bumps).toBe(1);
    expect(sim.state.position).toEqual(h.start);
    expect(sim.state.penaltyMs).toBe(HEIST_RULES.bumpPenaltyMs);
    expect(sim.remainingMs).toBe(h.config.executeMs - HEIST_RULES.bumpPenaltyMs);
    expect(collect(sim).some((e) => e.kind === 'bump')).toBe(true);
  });
});

describe('determinism', () => {
  function randomRun(seed: string, tier: number, inputSeed: number): Simulation {
    const h = generateHeist(seed, tier);
    const sim = new Simulation(h);
    const rng = mulberry32(inputSeed);
    let t = Math.floor(rng() * 2000);
    sim.apply({ t, kind: 'ready' });
    for (let i = 0; i < 400 && sim.state.phase !== 'ended'; i++) {
      t += 40 + Math.floor(rng() * 400);
      const dir = DIRECTIONS[Math.floor(rng() * 4)] ?? 'up';
      if (rng() < 0.03) sim.apply({ t, kind: 'ready' });
      else sim.apply({ t, kind: 'move', dir });
    }
    return sim;
  }

  it('replaying the input log reproduces the exact run', () => {
    for (const [seed, tier, inputSeed] of [
      ['det001', 1, 1],
      ['det002', 6, 2],
      ['det003', 12, 3],
      ['det004', 10, 4],
    ] as const) {
      const a = randomRun(seed, tier, inputSeed);
      const b = Simulation.replay(generateHeist(seed, tier), a.log, undefined, a.state.timeMs);
      expect(b.state).toEqual(a.state);
      expect(b.path).toEqual(a.path);
      expect(b.log).toEqual(a.log);
      expect(b.heatLog).toEqual(a.heatLog);
    }
  });

  it('the same inputs always give the same outcome', () => {
    const outcomes = [1, 2, 3].map(() => randomRun('same01', 5, 42).state);
    expect(outcomes[1]).toEqual(outcomes[0]);
    expect(outcomes[2]).toEqual(outcomes[0]);
  });

  it('snapshot -> restore resumes exactly mid-heist', () => {
    const h = generateHeist('resume', 9);
    const sim = new Simulation(h);
    toExecute(sim);
    const actions = h.optimal.actions;
    playActions(sim, actions.slice(0, 6));
    const snap = JSON.parse(JSON.stringify(sim.snapshot())) as ReturnType<Simulation['snapshot']>;
    const restored = Simulation.restore(snap);
    expect(restored.state).toEqual(sim.state);
    expect(restored.path).toEqual(sim.path);
    // Both continue identically, to a zero-Heat escape.
    playActions(sim, actions.slice(6), 6);
    playActions(restored, actions.slice(6), 6);
    expect(restored.state).toEqual(sim.state);
    expect(restored.heatLog).toEqual(sim.heatLog);
    expect(sim.state.outcome).toBe('escaped');
  });

  it('rejects inputs from the past', () => {
    const sim = new Simulation(generateHeist('past01', 1));
    sim.advance(5000);
    expect(() => sim.apply({ t: 4000, kind: 'ready' })).toThrow(/before the clock/);
  });
});

describe('summarize', () => {
  it('reports a finished run as plain, valid data', () => {
    const h = generateHeist('summary', 2);
    const sim = new Simulation(h);
    const start = toExecute(sim);
    playActions(sim, h.optimal.actions);
    const summary = summarize(sim);
    expect(summary.outcome).toBe('escaped');
    expect(summary.seed).toBe('summary');
    expect(summary.moves).toBe(h.optimal.moves);
    expect(summary.executeUsedMs).toBe((sim.state.endMs ?? 0) - start);
    expect(summary.glimpseUsedMs).toBe(0);
    const roundTrip: unknown = JSON.parse(JSON.stringify(summary));
    expect(isRunSummary(roundTrip)).toBe(true);
  });

  it('rejects malformed summaries', () => {
    expect(isRunSummary(null)).toBe(false);
    expect(isRunSummary({ seed: 'abc' })).toBe(false);
    const valid = summarize(new Simulation(generateHeist('summ02', 1)));
    expect(isRunSummary({ ...valid, outcome: 'won' })).toBe(false);
    expect(isRunSummary({ ...valid, bumps: 'three' })).toBe(false);
    expect(isRunSummary({ ...valid, moves: Number.NaN })).toBe(false);
  });
});

describe('hazards in play (hand-built rooms)', () => {
  //          x: 0123456789
  const ROOM = ['##########', '#S..Z...E#', '#.######.#', '#...L....#', '##########'];

  it('stepping onto an active laser adds Heat, then a grace period', () => {
    const h = heistFromRows(ROOM, { lasers: [{ pos: v(4, 1), on: 100, off: 2, offset: 0 }] });
    const sim = new Simulation(h);
    toExecute(sim);
    collect(sim);
    const steps: Direction[] = ['right', 'right', 'right'];
    steps.forEach((dir, i) => sim.apply({ t: tickTime(sim, i), kind: 'move', dir }));
    expect(sim.state.position).toEqual(v(4, 1));
    expect(sim.state.heat).toBe(1);
    // Still standing on it at the next boundaries: no more Heat during the grace period.
    sim.advance(tickTime(sim, 2 + HEIST_RULES.heatGraceTicks - 1));
    expect(sim.state.heat).toBe(1);
    sim.advance(tickTime(sim, 2 + HEIST_RULES.heatGraceTicks));
    expect(sim.state.heat).toBe(2);
    const heat = collect(sim).filter((e) => e.kind === 'heat');
    expect(heat).toHaveLength(2);
    expect(heat[0]).toMatchObject({ source: 'laser', heat: 1, at: v(4, 1) });
  });

  it('three Heat ends the heist softly as caught', () => {
    const h = heistFromRows(ROOM, { lasers: [{ pos: v(2, 1), on: 100, off: 2, offset: 0 }] });
    const sim = new Simulation(h);
    toExecute(sim);
    sim.apply({ t: tickTime(sim, 0), kind: 'move', dir: 'right' });
    sim.advance(tickTime(sim, 40));
    expect(sim.state.outcome).toBe('caught');
    expect(sim.state.heat).toBe(HEIST_RULES.maxHeat);
    expect(sim.heatLog.map((p) => p.tick)).toEqual([0, 3, 6]);
    expect(sim.apply({ t: tickTime(sim, 41), kind: 'move', dir: 'right' })).toBe(false);
  });

  it('a guard that sees the player at a tick boundary adds Heat', () => {
    // The player stands still at the start; the guard paces (1,3)-(1,2) just below.
    const guard = makeGuard('A', [v(1, 3), v(1, 2)], 1, 0, 2);
    const h = heistFromRows(ROOM, { guards: [guard] });
    const sim = new Simulation(h);
    toExecute(sim);
    collect(sim);
    sim.advance(tickTime(sim, 1)); // tick 1: guard at (1,2) facing down (away): unseen, but near
    expect(sim.state.heat).toBe(0);
    sim.advance(tickTime(sim, 2)); // tick 2: back at (1,3) facing up: (1,2) and (1,1) in view
    expect(sim.state.heat).toBe(1);
    const events = collect(sim);
    expect(events.some((e) => e.kind === 'heat' && e.source === 'guard')).toBe(true);
    expect(events.some((e) => e.kind === 'guard-near')).toBe(true);
  });

  it('a closed door is a bump; an open door lets the player through', () => {
    const rows = ['#######', '#S.D.E#', '#.###L#', '#######'];
    const door = { pos: v(3, 1), on: 2, off: 2, offset: 0 }; // open ticks 0-1, closed 2-3
    const sim = new Simulation(heistFromRows(rows, { doors: [door] }));
    toExecute(sim);
    collect(sim);
    sim.apply({ t: tickTime(sim, 0), kind: 'move', dir: 'right' }); // to (2,1)
    sim.apply({ t: tickTime(sim, 2), kind: 'move', dir: 'right' }); // door closed during tick 2
    expect(sim.state.position).toEqual(v(2, 1));
    expect(sim.state.bumps).toBe(1);
    expect(collect(sim).find((e) => e.kind === 'bump')).toMatchObject({
      reason: 'door',
      at: v(3, 1),
    });
    sim.apply({ t: tickTime(sim, 4), kind: 'move', dir: 'right' }); // open again
    expect(sim.state.position).toEqual(v(3, 1));
  });

  it('a pressure plate opens its door for good; vents teleport', () => {
    const rows = ['#########', '#S.D.V.E#', '#P#####L#', '#########'];
    const h = heistFromRows(rows, {
      plates: [{ plate: v(1, 2), door: v(3, 1) }],
      vents: [{ a: v(5, 1), b: v(7, 2) }],
    });
    const sim = new Simulation(h);
    toExecute(sim);
    collect(sim);
    const steps: Direction[] = ['right', 'right'];
    steps.forEach((dir, i) => sim.apply({ t: tickTime(sim, i), kind: 'move', dir }));
    expect(sim.state.bumps).toBe(1); // locked
    sim.apply({ t: tickTime(sim, 2), kind: 'move', dir: 'left' });
    sim.apply({ t: tickTime(sim, 3), kind: 'move', dir: 'down' }); // plate
    expect(sim.state.plateMask).toBe(1);
    const moves: Direction[] = ['up', 'right', 'right', 'right', 'right'];
    moves.forEach((dir, i) => sim.apply({ t: tickTime(sim, 4 + i), kind: 'move', dir }));
    // Last 'right' stepped into the vent at (5,1) and came out at (7,2) = the loot.
    expect(sim.state.position).toEqual(v(7, 2));
    expect(sim.state.lootCollected).toBe(1);
    const events = collect(sim);
    expect(events.some((e) => e.kind === 'plate')).toBe(true);
    expect(events.find((e) => e.kind === 'vent')).toMatchObject({ from: v(5, 1), to: v(7, 2) });
    sim.apply({ t: tickTime(sim, 9), kind: 'move', dir: 'up' }); // exit
    expect(sim.state.outcome).toBe('escaped');
  });
});

describe('isSimSnapshot', () => {
  it('accepts real snapshots and rejects malformed ones', () => {
    const sim = new Simulation(generateHeist('snap01', 3));
    toExecute(sim);
    const snap: unknown = JSON.parse(JSON.stringify(sim.snapshot()));
    expect(isSimSnapshot(snap)).toBe(true);
    expect(isSimSnapshot(null)).toBe(false);
    expect(isSimSnapshot({ ...sim.snapshot(), version: 2 })).toBe(false);
    expect(isSimSnapshot({ ...sim.snapshot(), log: [{ t: 5, kind: 'jump' }] })).toBe(false);
    expect(
      isSimSnapshot({
        ...sim.snapshot(),
        log: [
          { t: 9, kind: 'ready' },
          { t: 5, kind: 'ready' },
        ],
      }),
    ).toBe(false);
  });
});

describe('peek', () => {
  // A hazard-free room with the tier's rules, so standing still never gets the player caught.
  const ROWS = ['#########', '#S..L..E#', '#########'];
  function atTier(tier: number, peekAllowance: number): Simulation {
    const sim = new Simulation(heistFromRows(ROWS, {}, tier), {
      glimpseMultiplier: 1,
      peekAllowance,
    });
    toExecute(sim);
    collect(sim);
    return sim;
  }

  it('is limited by the tier and the allowance, and only after the delay', () => {
    const tier = 12; // peekCharges 3
    expect(atTier(tier, 99).peekAllowance).toBe(3);
    expect(atTier(tier, 1).peekAllowance).toBe(1);
    expect(atTier(1, 5).peekAllowance).toBe(0); // tutorial tiers have no peeks
    const sim = atTier(tier, 2);
    const start = sim.state.executeStartMs ?? 0;
    expect(sim.peekReadyInMs).toBe(HEIST_RULES.peekDelayMs);
    expect(sim.apply({ t: start + 100, kind: 'peek' })).toBe(false);
    expect(sim.apply({ t: start + HEIST_RULES.peekDelayMs, kind: 'peek' })).toBe(true);
    expect(sim.peeking).toBe(true);
    expect(collect(sim).some((e) => e.kind === 'peek' && e.remaining === 1)).toBe(true);
    // No overlapping peeks; the next one once this one ends.
    expect(sim.apply({ t: start + HEIST_RULES.peekDelayMs + 100, kind: 'peek' })).toBe(false);
    sim.advance(start + HEIST_RULES.peekDelayMs + HEIST_RULES.peekMs);
    expect(sim.peeking).toBe(false);
    expect(sim.apply({ t: sim.state.timeMs, kind: 'peek' })).toBe(true);
    sim.advance(sim.state.timeMs + HEIST_RULES.peekMs);
    expect(sim.peeksLeft).toBe(0);
    expect(sim.peekReadyInMs).toBeNull();
    expect(sim.apply({ t: sim.state.timeMs, kind: 'peek' })).toBe(false);
    expect(summarize(sim).peeksUsed).toBe(2);
  });

  it('is part of the input log: replay and resume reproduce it', () => {
    const sim = atTier(10, 2);
    const start = sim.state.executeStartMs ?? 0;
    sim.apply({ t: start + HEIST_RULES.peekDelayMs + 50, kind: 'peek' });
    sim.advance(start + HEIST_RULES.peekDelayMs + 300);
    const snap: unknown = JSON.parse(JSON.stringify(sim.snapshot()));
    expect(isSimSnapshot(snap)).toBe(true);
    if (!isSimSnapshot(snap)) return;
    const restored = Simulation.restore(snap, sim.heist);
    expect(restored.state).toEqual(sim.state);
    expect(restored.peeking).toBe(true);
    expect(restored.peeksLeft).toBe(1);
  });

  it('allows a peek during the planning phase (G4)', () => {
    const h = generateHeist('peekplan1', 3);
    const sim = new Simulation(h, {
      glimpseMultiplier: 1,
      peekAllowance: h.config.peekCharges,
    });
    sim.advance(h.config.glimpseMs + HEIST_RULES.blackoutMs);
    expect(sim.state.phase).toBe('planning');
    expect(sim.peekReadyInMs).toBe(0);
    expect(sim.apply({ t: sim.state.timeMs, kind: 'peek' })).toBe(true);
    expect(sim.peeking).toBe(true);
    sim.advance(sim.state.timeMs + HEIST_RULES.peekMs);
    expect(sim.peeking).toBe(false);
    // The peek counted against the allowance.
    expect(sim.peeksLeft).toBe(h.config.peekCharges - 1);
  });

  it('old snapshots without a peek allowance still restore (no peeks)', () => {
    const sim = new Simulation(generateHeist('peek02', 5));
    toExecute(sim);
    const snap = { ...sim.snapshot(), options: { glimpseMultiplier: 1 } };
    expect(isSimSnapshot(snap)).toBe(true);
    expect(Simulation.restore(snap).peekAllowance).toBe(0);
  });
});

describe('difficulty overrides (G5)', () => {
  //          x: 0123456789
  const ROOM = ['##########', '#S..Z...E#', '#.######.#', '#...L....#', '##########'];

  it('no guards removes patrols and their Heat', () => {
    const guard = makeGuard('A', [v(1, 3), v(1, 2)], 1, 0, 2);
    const h = heistFromRows(ROOM, { guards: [guard] });
    const sim = new Simulation(h, { glimpseMultiplier: 1, noGuards: true });
    expect(sim.hazards.hazards.guards).toHaveLength(0);
    expect(sim.heist.hazards.guards).toHaveLength(1); // the heist itself is unchanged
    expect(sim.overridesActive).toBe(true);
    toExecute(sim);
    collect(sim);
    sim.advance(tickTime(sim, 2)); // the guard would have seen the player here
    expect(sim.state.heat).toBe(0);
    expect(summarize(sim).overridden).toBe(true);
  });

  it('no peeks disables the peek allowance', () => {
    const h = generateHeist('ovrpeek1', 12);
    const sim = new Simulation(h, {
      glimpseMultiplier: 1,
      peekAllowance: h.config.peekCharges,
      noPeek: true,
    });
    expect(sim.peekAllowance).toBe(0);
    expect(sim.peeksLeft).toBe(0);
    toExecute(sim);
    expect(sim.peekReadyInMs).toBeNull();
    expect(sim.apply({ t: sim.state.timeMs, kind: 'peek' })).toBe(false);
    expect(sim.overridesActive).toBe(true);
  });

  it('fast timer scales the execute limit and clamps out-of-range values', () => {
    const h = generateHeist('ovrtimer1', 6);
    const sim = new Simulation(h, { glimpseMultiplier: 1, timerScale: 0.5 });
    const expected = Math.round(h.config.executeMs * 0.5);
    expect(sim.executeMs).toBe(expected);
    const start = toExecute(sim);
    expect(sim.phaseDurationMs).toBe(expected);
    expect(sim.remainingMs).toBe(expected);
    // The scaled deadline ends the run earlier than the tier limit.
    sim.advance(start + expected);
    expect(sim.state.outcome).toBe('timeout');
    const summary = summarize(sim);
    expect(summary.executeLimitMs).toBe(expected);
    expect(summary.overridden).toBe(true);
    // Clamped to [minTimerScale, 1].
    expect(new Simulation(h, { glimpseMultiplier: 1, timerScale: 0.01 }).options.timerScale).toBe(
      0.25,
    );
    expect(new Simulation(h, { glimpseMultiplier: 1, timerScale: 2 }).options.timerScale).toBe(1);
    expect(new Simulation(h, { glimpseMultiplier: 1 }).overridesActive).toBe(false);
  });

  it('overrides survive snapshot/restore and are validated', () => {
    const h = generateHeist('ovrsnap1', 5);
    const sim = new Simulation(h, {
      glimpseMultiplier: 1,
      noGuards: true,
      noPeek: true,
      timerScale: 0.75,
    });
    toExecute(sim);
    const snap: unknown = JSON.parse(JSON.stringify(sim.snapshot()));
    expect(isSimSnapshot(snap)).toBe(true);
    if (!isSimSnapshot(snap)) return;
    const restored = Simulation.restore(snap, h);
    expect(restored.options).toEqual(sim.options);
    expect(restored.state).toEqual(sim.state);
    expect(restored.executeMs).toBe(sim.executeMs);
    expect(
      isSimSnapshot({ ...sim.snapshot(), options: { glimpseMultiplier: 1, noGuards: 1 } }),
    ).toBe(false);
    expect(
      isSimSnapshot({ ...sim.snapshot(), options: { glimpseMultiplier: 1, timerScale: null } }),
    ).toBe(false);
  });

  it('rejects malformed summaries with a bad override flag', () => {
    const valid = summarize(new Simulation(generateHeist('ovrsum1', 1)));
    expect(valid.overridden).toBe(false);
    expect(isRunSummary({ ...valid, overridden: 'yes' })).toBe(false);
  });
});
