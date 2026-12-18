# Roadmap — Memory Heist

Ideas gathered from README.md, docs/ and the source. Each item is a checklist entry; work top-down.
Legend: `- [ ]` not started, `- [x]` done.

## Gameplay

- [x] **G1: In-game "show safest route" overlay.** A toggleable overlay that draws the solver's
      safe route (and ✕ where Heat was gained) while the heist runs, alongside the player's trail.
      Files: `src/scenes/Game.ts`, `src/logic/solver.ts`, `src/entities/RoomView.ts`.
- [x] **G2: Always-visible Heat display in the HUD.** Heat is only appended to the status line
      after a heat event; show `Heat n/max` from the start of the heist.
      Files: `src/scenes/Game.ts` (status text), `src/ui/Hud.ts`.
- [x] **G3: Custom seed picker on the Briefing screen.** Let the player type a seed (and tier)
      instead of only picking a random seed / tier cycle.
      Files: `src/scenes/Briefing.ts`, `src/scenes/heistData.ts`, `src/logic/rng.ts`.
- [x] **G4: Peek available during the planning phase.** Peeks currently only start after the
      execute phase begins (5 s delay). Allow peeking in the planning phase too.
      Files: `src/logic/simulation.ts`, `src/scenes/Game.ts`.
- [x] **G5: Difficulty override modes.** Toggleable per-run options: no guards, no peek,
      fast timer (custom heist options alongside `glimpseMultiplier` / `peekAllowance`).
      Files: `src/config/tiers.ts`, `src/logic/simulation.ts`, `src/scenes/Game.ts`.
- [x] **G6: Expanded phase teaching hints.** Hints that explain doors, lasers, plates and vents
      when those hazards first matter.
      Files: `src/scenes/Game.ts` (`phaseHint`).

## Meta (progression, stats, profiles)

- [x] **M1: Achievements / perfect-run tracking.** Derive achievements and a "perfect run"
      flag from `ProfileSave.history` (3-star escapes, zero-Heat escapes, zero-bump escapes,
      daily streak, peek earnings) and show them in Stats/Profile.
      Files: `src/logic/achievements.ts` (new), `src/scenes/Stats.ts`, `src/logic/profile.ts`.
- [x] **M2: Tier unlock indicators.** Show which tiers are unlocked (from
      `ProfileSave.unlockedTier`) on the Title / ProfilePicker screens.
      Files: `src/scenes/Title.ts`, `src/scenes/ProfilePicker.ts`.
- [x] **M3: Profile comparison.** Compare two profiles: shared best score per tier, common
      Daily Heist days, merged totals.
      Files: `src/logic/profile.ts` (`mergeProfiles` is the model), `src/ui/Dialog.ts`,
      `src/scenes/Stats.ts`.
- [x] **M4: Daily calendar heatmap.** Render the Daily Heist results as a month/day heatmap
      in Stats.
      Files: `src/logic/metrics.ts`, `src/scenes/Stats.ts`, `src/ui/Chart.ts`.

## Quality of life

- [x] **Q1: Pause menu expansion.** Add Settings and How to Play to the Pause scene (Resume /
      Restart already exist).
      Files: `src/scenes/Pause.ts`.
- [x] **Q2: Settings accessible mid-heist.** Open Settings from the Pause overlay to change
      sound, motion, controls, etc. while a heist is saved.
      Files: `src/scenes/Pause.ts`, `src/storage/store.ts`.
- [x] **Q3: Touch improvements.** Haptic patterns per action; hold-to-repeat on the D-pad.
      Files: `src/ui/Dpad.ts`, `src/audio/AudioEngine.ts`, `src/logic/input.ts`.
- [x] **Q4: Result replay controls.** Step through ticks, speed up, loop the result replay.
      Files: `src/scenes/Result.ts`.

## Performance

- [x] **P1: Draw batching / less per-frame allocation in entities.** Reduce allocations in
      `TileView`, `GuardView`, `HazardView`, `FogLayer` (cache tile textures, reuse draw buffers).
      Files: `src/entities/*.ts`.

## Testing

- [ ] **T1: Playwright browser e2e.** Smoke tests for the main flows (launch → heist →
      result, offline PWA load, resume).
      Files: `tests/e2e/`, new devDependency.
- [x] **T2: Property/fuzz tests for determinism.** Random seeds: generator invariants,
      solver finds a zero-Heat route, simulation replay reproduces the input log.
      Files: `tests/fuzz.test.ts`, existing pure modules.
- [x] **T3: More layout viewports.** Added 540x720 and 1280x720 to the pure layout tests
      (320x568 still needs layout work and is left for later).
      Files: `tests/layout.test.ts`.

## Notes on the remaining items

- **G5 (difficulty overrides):** needs new `HeistOptions` fields in `logic/simulation.ts`
  (`noGuards`, `timerScale`) plus snapshot validation, Briefing toggles and Game wiring, and
  tests; deferred to keep the deterministic simulation contract stable in this pass.
- **P1 (draw batching):** TileView now reuses a scratch rect while drawing, HazardView caches
  glyph geometry and plate cycles, GuardView skips redundant visibility updates, and the
  safe-route overlay only redraws when its inputs change.
- **T1 (Playwright e2e):** requires installing Playwright and browser binaries (network /
  sandbox dependent), so it was not added here.
