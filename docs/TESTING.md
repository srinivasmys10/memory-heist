# Testing Memory Heist

## Automated

```bash
npm run verify     # lint, format check, unit tests, production build, dist checks
```

The unit tests cover the pure logic: PRNG, generator constraints and solvability, solver, guard
patrols and vision, door/laser cycles, deterministic simulation and replay, scoring, metrics,
adaptive tiers, links, palettes (contrast), layouts at all target viewports, the save codec,
migrations, merge, storage persistence, exact resume, and background heist generation.

## Offline / PWA

Service workers only run on `https://` or `localhost`, so test the production build:

1. `npm run build && npm run preview`, open the printed URL in Chrome.
2. DevTools > **Application > Manifest**: no errors, the "Installability" section is clean, and the
   install icon appears in the address bar.
3. **Application > Service workers**: `sw.js` is activated. **Cache storage** lists the precache.
4. **Network** tab > throttling **Offline**, then reload: the game loads and a heist can be played
   start to finish. Saves keep working (they are in localStorage, not the cache).
5. Update check: change any visible text, rebuild, reload once online. An "An update is ready ·
   Reload" toast appears; saves and an interrupted heist survive the reload.

Lighthouse 12 and later no longer has a PWA category; installability is reported in the
Application panel (step 2).

## Performance (please report these numbers)

1. Build and preview as above, then open `http://localhost:4173/?perf#seed=perf01&tier=12`
   (the hardest tier; `?perf` shows the frame-time overlay).
2. DevTools > **Performance** > CPU: **4x slowdown**; device toolbar at 390x844, DPR 3.
3. Play the heist for 60 seconds (glimpse, then moving in the dark). The overlay shows the FPS of the
   last 2 seconds, p95 and worst frame times, and the FPS and slow-frame share over the last 600
   frames. In the console, `memoryHeistPerf.report()` returns the same numbers.
4. If sustained FPS drops below 50, the game lowers its render resolution from 3x to 2x once (a
   console message says so). Report the numbers before and after.

Lighthouse (Performance, mobile): DevTools > **Lighthouse** > Mode Navigation, Device Mobile,
category Performance, on the `npm run preview` URL (not `npm run dev`).

Measured in the build sandbox (Node, not a browser, so relative only): the simulation and scoring
cost about 6 microseconds per frame on tier 12, the hazard tables about 1 ms per heist, rebuilding a
30-second run about 4 ms. Rendering dominates frame time; it can only be measured in a browser.

## Manual checklist (Chrome desktop, Safari iOS, Chrome Android)

- [ ] First launch: create a profile; reload: same profile.
- [ ] Portrait and landscape on a phone: board and HUD fit, nothing overlaps; rotate mid-heist.
- [ ] Keyboard only: menus (arrows/Tab, Enter), heist (arrows/WASD, Space, Q, P/Esc), dialogs.
- [ ] Touch only: D-pad and swipe modes, ready/Go/Peek/Pause buttons, dialogs and text fields.
- [ ] Mouse: click a neighbouring tile to step.
- [ ] Close the tab mid-heist, reopen: **Resume heist** continues at the same tick and time.
- [ ] Export a save code on one browser, import into another: Merge and Replace; a damaged code is
      rejected and changes nothing.
- [ ] Sound on/off and volume; muted play is fully possible; audio stops when the tab is hidden.
- [ ] Reduced motion (device setting and in-game): no sweeps, slides, particles or replays.
- [ ] High contrast and colour-blind palettes; every tile still distinguishable by shape.
- [ ] Screen reader (VoiceOver / TalkBack): menu focus and heist phases are announced.
- [ ] Shared link `#seed=...&tier=...` opens that heist; Daily Heist is the same on two devices.
