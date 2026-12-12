# Memory Heist

A stealth-puzzle game that trains working memory, concentration and decision speed. You glimpse a
room and its guard patrols, the lights go out, and you steal the loot and escape from memory.

Stack: TypeScript (strict) · Phaser 3.90 · Vite 8 · Vitest 5 · vite-plugin-pwa 2 · ESLint 10 +
typescript-eslint · Prettier. No backend, no network calls at runtime, all art and audio procedural.

## Requirements

- Node.js 22.13+ (24 LTS recommended, see `.nvmrc`)
- npm 10+

## Scripts

| Command                | What it does                                                       |
| ---------------------- | ------------------------------------------------------------------ |
| `npm run dev`          | Dev server on your LAN (`--host`) so you can open it on a phone    |
| `npm run build`        | Type-check, then production build to `dist/` (with service worker) |
| `npm run preview`      | Serve `dist/` locally (the only way to test the PWA/offline)       |
| `npm run lint`         | ESLint (type-aware, strict)                                        |
| `npm run format`       | Prettier write                                                     |
| `npm run format:check` | Prettier check (CI)                                                |
| `npm test`             | Vitest unit tests (pure logic only)                                |
| `npm run icons`        | Regenerate PWA icons in `public/` from `public/icon.svg`           |
| `npm run check:dist`   | After a build: PWA manifest, offline precache, size budget         |
| `npm run verify`       | Everything CI runs, in order                                       |

Deploying: [docs/DEPLOY.md](docs/DEPLOY.md) (Cloudflare Pages, GitHub Pages).
Testing offline, performance and devices: [docs/TESTING.md](docs/TESTING.md).

## Structure

```
src/
  main.ts            Phaser game config, gesture locks, service worker, toasts
  config/            constants.ts, palette.ts, tiers.ts (TierConfig table, HEIST_RULES, DAILY)
  logic/             pure, no Phaser (enforced by ESLint): rng, events, grid, input, profile,
                     guards, hazards, generator, solver, simulation, metrics, scoring, daily,
                     profile (save schema, merge), migrate, saveCodec (save codes),
                     adaptive (nextTier), links (#seed=..&tier=..)
  scenes/            Boot, Title, ProfilePicker, Briefing, Game, Pause, Result, Stats,
                     Profile, Settings, HowToPlay (+ BaseScene.ts shared plumbing)
  entities/          TileView (Canvas 2D tile shapes), RoomView, HazardView, GuardView,
                     Player, FogLayer
  ui/                layout.ts (pure layout maths), display.ts, Button, Dpad, Hud, Toast,
                     Dialog (DOM dialogs for names, codes, files), Avatar, Chart, Particles,
                     Announcer (screen reader), PerfMonitor + perfStats (frame times)
  audio/             AudioEngine.ts (procedural Web Audio: ambience, footsteps, cues)
  workers/           heist.worker.ts + heistPool.ts (heists built off the main thread, cached)
  storage/           store.ts (versioned localStorage save, in-memory fallback)
tests/               Vitest specs
public/              icons
```

## How a heist works (code map)

- `logic/generator.ts`: `generateHeist(seed, tier)`. Seeded maze with loops and rooms, then
  start/loot/exit placement. Every candidate is verified by `logic/solver.ts` (BFS over
  position, loot collected and tick) and rejected unless the optimal path length is inside the
  tier's `pathRange` and fits the time limit.
- `logic/simulation.ts`: deterministic fixed-tick state machine over integer milliseconds:
  glimpse, blackout, planning, execute, ended. It records its own input log, and
  `Simulation.restore(snapshot)` rebuilds a run exactly by regenerating and replaying it.
- `scenes/Game.ts` only renders the simulation and forwards input to it.

## Hazard rules (shared by solver, simulation and views)

- Everything moves on the execute tick (`tickMs` per tier). "Tick k" is the interval after the
  k-th tick boundary. Doors and lasers follow `[on, off]` cycles; guards walk their path out and
  back, `speed` tiles per tick.
- Stepping onto a tile during tick k uses door/laser state at k. At each boundary the player's
  tile is checked against lasers and guard vision: each hit is +1 Heat, then
  `heatGraceTicks` of grace. `maxHeat` Heat = caught (soft fail).
- Guards see `guardVision` tiles ahead, widening from distance 2; walls and doorways block sight.
- Pressure plates open their linked door for good. Vents connect in both directions.
- The generator only accepts heists where the solver finds a zero-Heat route in time.

## Scoring (config: `SCORING` and `METRICS` in `src/config/tiers.ts`)

Score = escape 1000 + 250 per loot + speed (up to 300, by share of time left) + ready early
(up to 200, by share of the unassisted glimpse left) − 75 per bump − 250 per Heat, floored at 0.
Speed and ready-early bonuses only apply to Heat-free escapes and shrink 25% per bump.
Stars: 1 for any escape, 2 at 68% of the heist's maximum, 3 at 80% with zero Heat.
Metrics: memory accuracy (bumps and laser hits per move attempt), route deviation from the
solver's safe route, median decision time, idle time, glimpse use, and accuracy per minute and
per half of the heist. The result screen rebuilds the run from its input log to compute them.

## Adaptive tiers, links, Peek (config: `ADAPTIVE`, `PEEK`, `ASSISTS` in `src/config/tiers.ts`)

- `nextTier(history, current)` in `logic/adaptive.ts` runs after every heist. It looks at the
  last 3 non-Daily heists played at the current tier: 3 escapes with at most 1 Heat in total and
  on average at most 80% of the time used = up one tier; 2 failures = down one tier; otherwise
  hold. Replays of other tiers never move it. Any escape unlocks the next tier for free replay.
- Heist links: `https://<site>/#seed=abc123&tier=4` opens that exact heist (after creating a
  profile on first launch). "Copy link" on the result screen builds one.
- Peek (Q or the HUD button): from tier 3, after 5 s of the dark phase, shows the room for 0.8 s.
  Each tier caps peeks per heist; the profile's bank starts at 3 and earns +1 per 3-star escape
  and +1 for escaping the day's scored Daily Heist. Peeks are inputs to the simulation, so
  replays and resumed heists reproduce them.

## Controls

| Input    | Move                                    | Other                              |
| -------- | --------------------------------------- | ---------------------------------- |
| Keyboard | Arrows or WASD (hold to repeat)         | Space ready, Q peek, P / Esc pause |
| Mouse    | Click a tile next to you, or the D-pad  | Hover outlines the target          |
| Touch    | D-pad (tap or hold) or swipe (Settings) | Pause button                       |

Every method goes through one move gate (`logic/input.ts`): one tile per input, at most one
move per `INPUT.minMoveIntervalMs`, and at most one buffered move.

## Audio, motion, accessibility, performance

- Audio is generated with the Web Audio API after the first tap or key press: a quiet room tone,
  footsteps with varied pitch, a soft bump, a laser hum (only while the room is lit), distant
  footsteps as the guard cue, a pluck for loot, a chime for escaping and a low tone for being
  caught. It suspends when paused, hidden or muted. Phaser's own sound system is disabled.
- Motion: eased scene fades, staggered title buttons, dust in the light and loot sparkles (capped
  at 64 particles per scene). Reduced motion (device setting or in-game) turns all of it off.
- Screen readers: menu focus, heist phases, loot, Heat and outcomes are announced through an
  aria-live region. Every action works with keyboard only and with touch only.
- Heists are generated in a Web Worker while the briefing is read (falls back to the main thread),
  and cached for retries, results and resume.
- Dynamic resolution: sustained gameplay below 50 FPS lowers the render pixel ratio from 3x to 2x
  once. `?perf` in the URL shows a frame-time overlay (see docs/TESTING.md).

## Rendering

The canvas renders at full device-pixel resolution (capped at 3x, `RENDER.maxPixelRatio` in
`src/config/constants.ts`). Scenes still lay out in CSS pixels: each scene camera zooms by the
pixel ratio. See `src/ui/display.ts`.

## Saves and hosting (important)

- Everything lives in one versioned JSON document under `memory-heist:v1` in localStorage: up
  to 4 profiles, each with settings, tiers, the last 100 results, personal bests, Daily Heist
  history and streak, Peek charges, cosmetics, last seed and any interrupted heist.
- Saves are **per browser and per origin**. Keep the deployed domain stable (changing it, or
  the GitHub Pages path, starts an empty save). Use Profile, Export save / Import save to move
  between devices or browsers. Codes and files carry a CRC-32 checksum; damaged or edited saves
  are rejected and never overwrite anything.
- An unreadable save is copied to `memory-heist:v1:backup:<time>` before a fresh one starts. A
  save written by a newer version is never touched by an older cached copy of the game.
- In-progress heists are saved every 3 s and on tab hide / page close, and resume exactly.
- After the first completed heist the game asks the browser for persistent storage
  (`navigator.storage.persist()`), so the save is less likely to be evicted.
- Schema changes: bump `SAVE_VERSION` in `logic/profile.ts` and add a step to `MIGRATIONS` in
  `logic/migrate.ts`. If heist generation changes, bump `GENERATOR_VERSION` in
  `logic/generator.ts` (interrupted heists from older versions are then dropped, progress kept).
- Development builds (`npm run dev`) unlock every tier on the Briefing screen.
