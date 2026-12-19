import { expect, test, type Locator, type Page } from '@playwright/test';

const STORAGE_KEY = 'memory-heist:v1';

interface Snapshot {
  readonly seed: string;
  readonly tier: number;
  readonly timeMs: number;
  readonly options: { readonly noGuards?: boolean; readonly timerScale?: number };
}

interface ActiveRun {
  readonly mode: string;
  readonly snapshot: Snapshot;
}

interface Profile {
  readonly name: string;
  readonly activeRun: ActiveRun | null;
  readonly history: readonly {
    readonly outcome: string | null;
    readonly seed: string;
    readonly assisted: boolean;
  }[];
}

interface SaveRoot {
  readonly activeProfileId: string | null;
  readonly profiles: readonly Profile[];
}

async function readSave(page: Page): Promise<SaveRoot | null> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as SaveRoot);
  }, STORAGE_KEY);
}

async function waitForRun(page: Page, seed?: string): Promise<ActiveRun> {
  await expect
    .poll(
      async () => {
        const root = await readSave(page);
        const run = root?.profiles.find((p) => p.name === 'E2E')?.activeRun ?? null;
        if (run === null) return false;
        return seed === undefined || run.snapshot.seed === seed;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  const root = await readSave(page);
  const run = root?.profiles.find((p) => p.name === 'E2E')?.activeRun ?? null;
  if (run === null) throw new Error('active run was not saved');
  return run;
}

const statusRegion = (page: Page): Locator => page.locator('.sr-only[role="status"]');

/** Give a scene change a moment to build and attach its keyboard navigation. */
const settle = async (page: Page): Promise<void> => {
  await page.waitForTimeout(250);
};

/** A key press with a short pause so Phaser processes it in its own frame. */
async function tap(page: Page, key: string, waitMs = 80): Promise<void> {
  await page.keyboard.press(key);
  await page.waitForTimeout(waitMs);
}

/** Keyboard menu navigation: focus the first button, move down N times, press Enter. */
async function activateMenuItem(page: Page, index: number): Promise<void> {
  await tap(page, 'Tab');
  for (let i = 0; i < index; i++) await tap(page, 'ArrowDown');
  await tap(page, 'Enter');
}

/** First launch: create the profile through the DOM dialog and wait for the title screen. */
async function createProfile(page: Page): Promise<void> {
  await page.goto('/');
  const input = page.locator('.dialog__input');
  await expect(input).toBeVisible();
  await input.fill('E2E');
  await page.getByRole('button', { name: 'Create profile' }).click();
  await expect(page.locator('.dialog')).toHaveCount(0);
  await expect(page.locator('#game canvas')).toBeVisible();
  await settle(page);
}

test('launch -> heist -> escape -> result', async ({ page }) => {
  await createProfile(page);

  // Title: Continue is 0, New Heist is 1.
  await activateMenuItem(page, 1);
  await settle(page);
  // Briefing: Start heist is 0, Custom seed is 1. Type the fixed seed into the dialog.
  await tap(page, 'Tab');
  await tap(page, 'ArrowDown');
  await tap(page, 'Enter');
  const seedInput = page.locator('.dialog__input');
  await expect(seedInput).toBeVisible();
  await seedInput.fill('e2etest');
  await page.getByRole('button', { name: 'Set seed' }).click();
  await expect(page.locator('.dialog')).toHaveCount(0);
  await settle(page);

  // Briefing actions: 0 Start, 1 Custom seed, 2 Guards, 3 Peeks, 4 Fast timer, 5 Back.
  // Enable the fast-timer override, then start.
  for (let i = 0; i < 3; i++) await tap(page, 'ArrowDown');
  await tap(page, 'Enter'); // Fast timer: On
  for (let i = 0; i < 4; i++) await tap(page, 'ArrowUp');
  await tap(page, 'Enter');

  const started = await waitForRun(page, 'e2etest');
  expect(started.snapshot.tier).toBe(1);
  expect(started.snapshot.options.timerScale).toBe(0.75);
  await expect(statusRegion(page)).toContainText('Glimpse.');

  // Skip the glimpse, let the blackout run, skip the planning pause.
  await tap(page, 'Space');
  await expect(statusRegion(page)).toContainText('Lights out.');
  await expect(statusRegion(page)).toContainText('Plan your route.');
  await tap(page, 'Space');
  await expect(statusRegion(page)).toContainText('Go.');

  // Optimal route for seed "e2etest" tier 1: 4 down, 4 left, 4 up.
  const route = [
    'ArrowDown',
    'ArrowDown',
    'ArrowDown',
    'ArrowDown',
    'ArrowLeft',
    'ArrowLeft',
    'ArrowLeft',
    'ArrowLeft',
    'ArrowUp',
    'ArrowUp',
    'ArrowUp',
    'ArrowUp',
  ];
  for (const key of route) {
    await page.keyboard.press(key);
    await page.waitForTimeout(180);
  }

  // The result screen rebuilds the run and announces itself with the score summary.
  await expect(statusRegion(page)).toContainText('stars', { timeout: 15_000 });
  await expect
    .poll(async () => {
      const root = await readSave(page);
      const profile = root?.profiles.find((p) => p.name === 'E2E');
      return profile?.activeRun === null && profile.history.length === 1
        ? profile.history[0]
        : null;
    })
    .toMatchObject({ outcome: 'escaped', seed: 'e2etest', assisted: true });
});

test('interrupted heist resumes after reload', async ({ page }) => {
  await createProfile(page);

  // New Heist -> Start heist immediately.
  await activateMenuItem(page, 1);
  await settle(page);
  await tap(page, 'Tab');
  await tap(page, 'Enter');
  await waitForRun(page);

  // Reload while the glimpse is running: Title now begins with "Resume heist".
  await page.reload();
  await expect(page.locator('#game canvas')).toBeVisible();
  await settle(page);
  await activateMenuItem(page, 0);

  // A restored run opens paused; Escape resumes it and the glimpse continues.
  await settle(page);
  await tap(page, 'Escape');
  await expect(statusRegion(page)).toContainText('Glimpse.', { timeout: 10_000 });
  await tap(page, 'Space');
  await expect(statusRegion(page)).toContainText('Lights out.');
  const root = await readSave(page);
  const profile = root?.profiles.find((p) => p.name === 'E2E');
  expect(profile?.activeRun).not.toBeNull();
});

test('loads offline from the service worker cache', async ({ page, context }) => {
  await createProfile(page);
  // Wait until the PWA service worker is installed and controlling the page.
  await page.waitForFunction(async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null;
  });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#game canvas')).toBeVisible();
  await expect(page.locator('#splash')).toHaveCount(0);

  // The title menu still works offline (focusing the first button is announced).
  await settle(page);
  await tap(page, 'Tab');
  await expect(statusRegion(page)).toContainText('button 1 of');
});
