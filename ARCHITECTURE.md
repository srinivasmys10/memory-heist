# Architecture

This document describes how Memory Heist is put together. It is for contributors; for the game
behaviour rules see README.md, docs/DEPLOY.md and docs/TESTING.md.

## Overview

Memory Heist is a static, single-page stealth-puzzle game built with Vite + Phaser 3.90.
The whole page is the game: no server, no runtime network calls (enforced by `public/_headers`).

The key idea is a strict separation of concerns:

- **Pure logic** (`src/logic/`, `src/config/`) never touches the DOM, the Phaser runtime or the
  timer. Pure modules are deterministic and unit-tested in Node.
- **Scenes** (`src/scenes/`) own Phaser, input, rendering and game flow.
- **State changes go through one bus** (`src/logic/events.ts`) plus the save store
  (`src/storage/store.ts`); scenes never import each other's modules.
- A **deterministic simulation** (`src/logic/simulation.ts`) replays a heist from
  `(seed, tier)` plus an input log, so any run can be replayed, resumed and compared with the
  solver path.

Everything is derived from `(seed, tier)`: same inputs, same heist.

## Layer diagram

```
src/main.ts                 app bootstrap: store, bus, Phaser game, PWA, page gesture locks
src/config/                 app-wide constants, tiers/rules, palette
src/logic/                  pure, deterministic game logic (grid, rng, generator, hazards,
                            guards, simulation, solver, input, scoring, metrics, adaptive,
                            daily, links, migrate, profile, saveCodec, events)
src/workers/                heistPool (background heist generation) + heist.worker
src/entities/               Phaser display entities: Player, RoomView, TileView, FogLayer,
                            GuardView, HazardView
src/scenes/                 Phaser scenes (Boot, Title, ProfilePicker, Briefing, Game, Pause,
                            Result, Stats, Profile, Settings, HowToPlay) + scene data contracts
src/ui/                     DOM UI: Button, Dialog, Toast, Hud, Dpad, Avatar, Chart, Announcer,
                            Particles, display, layout, PerfMonitor, perfStats
src/audio/                  AudioEngine (procedural Web Audio; no files)
src/storage/                store.ts (localStorage backend + in-memory fallback, migrations)
src/style.css                hand-written page styles
tests/                      one vitest file per pure module (+ store, input, layout, ...);
                           tests run in Node, no Phaser, no DOM
public/                     static assets, _headers (hosting rules), icons
scripts/                   check-dist.mjs (post-build sanity check)
docs/                      DEPLOY.md, TESTING.md
```

Dependency direction (one way only):

```
scenes → logic, entities, ui, workers, storage, audio
logic (simulation/generator/hazards/guards) → config (no scene imports)
ui (DOM layers) → logic/events, config (no Phaser import)
workers → logic/generator (same code, worker copy)
main.ts → all scene modules, store, bus
```

Scenes reference each other only through scene keys from `SCENES` in `src/config/constants.ts`.
Scenes exchange heist data through the plain contract types in `src/scenes/heistData.ts`.

## Config (`src/config/`)

- `constants.ts` — app identity, storage key, scene keys, input feel, motion, render caps.
- `tiers.ts` — difficulty tiers (1..5?), rules, scoring, peek/adaptive policy tables.
- `palette.ts` — colour palette (`Palette` type) plus `cssColor`; swapping the palette
  (contrast / colour-blind settings) is a drop-in change.

## Logic (`src/logic/`) — the deterministic core

Each module has a one-line contract at the top of the file; read those first.

- `rng.ts` — seeded PRNG (mulberry32); the only randomness source.
- `grid.ts` — tile grid model (pure, immutable).
- `generator.ts` — seeded heist generation: recursive-backtracker maze, inner-wall knockouts,
  loot, exit, guards, hazards. A heist is `(seed, tier)`.
- `guards.ts` — deterministic ping-pong patrols; position at any tick is a pure function.
- `hazards.ts` — doors/lasers on fixed cycles, vision cones, plates, vents. `HazardMap`
  precomputes a hazard period into flat byte arrays; solver, simulation and views read it in
  O(1).
- `simulation.ts` — fixed-tick state machine (glimpse → blackout → planning → execute →
  ended). The tick loop is driven by a clock; pausing stops the clock. `SimSnapshot` allows
  saving/resuming a run. Heat rules and timing are documented in the file header and shared
  with the solver.
- `solver.ts` — BFS over (position, collected loot, pressed plates, tick); proves a
  zero-Heat route exists within the time limit.
- `input.ts` — input timing/gesture rules shared by keyboard, swipe, D-pad and mouse.
- `links.ts` — shareable heist links (`#seed=...&tier=...`); a link replays the same heist.
- `scoring.ts`, `metrics.ts` — score/stars and per-heist metrics, pure functions over
  plain data.
- `adaptive.ts` — after each heist, continue tier is recomputed from recent history.
- `daily.ts` — one seed per UTC day.
- `migrate.ts`, `profile.ts`, `saveCodec.ts` — save schema, migrations, profiles, codec.
- `events.ts` — minimal typed event bus used by scenes, logic and UI for cross-talk.

## Workers (`src/workers/`)

- `heist.worker.ts` — Web Worker running the same `logic/generator.ts` code, so the result is
  identical to the main thread.
- `heistPool.ts` — `HeistPool` asks the worker for a heist (seed, tier), caches finished
  heists by `seed|tier`, and falls back to main-thread generation when workers are unavailable.
  Hard tiers are generated during the briefing.

## Scenes (`src/scenes/`)

The Phaser game boots with the scene list in `src/main.ts`: Boot, Title, ProfilePicker,
Briefing, Game, Pause, Result, Stats, Profile, Settings, HowToPlay. `BaseScene` is the common
Phaser scene base; scenes communicate through `SCENES` keys and the `appBus`.

Scene data (heist start, mode, seed) crosses scenes through the contracts in
`src/scenes/heistData.ts` (see `HeistStart`), which validates every value.

Game flow: Title (mode: continue / new / daily) → ProfilePicker/Profile → Briefing (gets the
heist via the pool) → Game (renders the simulation state; input drives the simulation) →
Pause (overlay) → Result (scoring, metrics, record) → Stats/Profile/Settings/HowToPlay.
Heist links (`#seed=...&tier=...`) set a pending link in `heistData.ts` and open the heist from
the title.

## Simulation ↔ rendering ↔ input

Scenes never decide outcomes. They:

1. construct a `Simulation` from `(seed, tier)` plus options,
2. tick it with input events (moves, ready/peek commands),
3. read the resulting state (`SimState`, phase, hazard/heat/loot positions) and render it
   with the entities in `src/entities/`.

Input is normalised in `src/logic/input.ts` (keyboard, swipe, D-pad, mouse) and forwarded to
the simulation. Input timing and gesture rules are shared so all controls feel identical.

## Entities and rendering

- Rendering is canvas 2D inside Phaser (no DOM canvas): tile drawing is in `TileView`
  (`src/entities/TileView.ts`) — every tile kind has a distinct shape, not just a colour.
- `RoomView`, `FogLayer`, `GuardView`, `HazardView` draw the current heist state.
- `Player` is a tweens-based token; under reduced motion moves are instant and bumps fade.
- Full device-pixel rendering is handled by `src/ui/display.ts` (Phaser `Scale mode NONE`,
  sized/zoomed manually); dynamic resolution is in `src/ui/PerfMonitor.ts` +
  `src/ui/perfStats.ts`.
- DOM layers (dialogs, toast, buttons, avatar, chart, announcer, dpad) live in `src/ui/`.
  `Dialog` is DOM (not Phaser) for text input and file pickers.

## Persistence and save flow

- `src/storage/store.ts` — one versioned JSON document under the `STORAGE_KEY` in
  localStorage; in-memory fallback when storage is unavailable. Unreadable/newer saves are
  copied to a backup key first; reads never throw.
- Schema lives in `src/logic/profile.ts`; `src/logic/migrate.ts` runs migrations
  (`MIGRATIONS[n]` upgrades version n to n+1; `SAVE_VERSION`).
- Codec for export/import: `src/logic/saveCodec.ts`.
- Autosave every `SAVE.autosaveMs` while a run is active, plus on hide / page close.

## Audio, motion, accessibility

- `src/audio/AudioEngine.ts`: procedural Web Audio, no files. The AudioContext is created
  after the first user gesture and is suspended while paused/hidden/sound off.
- Reduced motion setting switches DOM (`document.documentElement.classList` `reduce-motion`)
  and canvas tweens (Player, Particles).
- `src/ui/Announcer.ts`: screen-reader announcements via an aria-live region; every
  meaningful phase change/outcome is also announced.

## Build, test, CI

- Vite config (`vite.config.ts`): base path configurable (`BASE_PATH`, needed for GitHub
  Pages). PWA via `vite-plugin-pwa` (`registerType: autoUpdate`, precache everything, so the
  game is fully playable offline). The worker is built as an ES module worker.
- `vitest.config.ts` is separate: tests target pure modules only (logic/, ui/layout.ts,
  perfStats) in Node. Per-module test files live in `tests/`.
- `npm run verify` = lint + format check + tests + build + dist check; CI (`.github/workflows/ci.yml`)
  runs it on pushes/PRs.

## Conventions

- Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `noUnusedLocals/Parameters`,
  `verbatimModuleSyntax`) in `tsconfig.json`; typecheck is part of `build`.
- ESLint flat config + Prettier; `format:check` enforced.
- Pure modules must not import Phaser or DOM. DOM/Phaser modules may import pure logic but
  logic may not import scenes/entities/ui.
- New tunable numbers go in the appropriate config file, not scattered literals.
