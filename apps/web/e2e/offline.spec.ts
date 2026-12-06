import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page, type Response } from '@playwright/test';
import { runSession } from './helpers';

/** Waits until the service worker has installed (its precache is complete) and controls the page. */
async function controlled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });
}

/**
 * The service worker (project `offline-sw`: the Pages build under /openchess/, service workers
 * allowed): after one visit, a reload with no network starts the app from its cache, the bundle
 * loads, Stockfish starts and a drill session runs.
 */
test('after one visit, the app, the bundle, Stockfish and a session work offline', async ({ page, context }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByText(/\(from game data\)$/).first()).toBeVisible();
  await controlled(page);

  await context.setOffline(true);
  const responses: Response[] = [];
  page.on('response', (response) => responses.push(response));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByText(/\(from game data\)$/).first()).toBeVisible();
  const bundle = responses.find((r) => /\/openchess\/assets\/.*\.sqlite-.*\.gz$/.test(r.url()));
  expect(bundle?.fromServiceWorker()).toBe(true);
  const wasm = responses.find((r) => /\/openchess\/assets\/sql-wasm.*\.wasm$/.test(r.url()));
  expect(wasm?.fromServiceWorker()).toBe(true);

  // Stockfish starts from the cache: its worker script and wasm load and the engine answers.
  const engine = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const worker = new Worker(`${document.baseURI.replace(/[^/]*$/, '')}stockfish/stockfish-19-lite-single.js`);
        const timer = setTimeout(() => reject(new Error('no answer from Stockfish')), 30_000);
        worker.onerror = (event) => reject(new Error(event.message || 'worker error'));
        worker.onmessage = (event) => {
          if (String(event.data).startsWith('uciok')) {
            clearTimeout(timer);
            worker.terminate();
            resolve('uciok');
          }
        };
        worker.postMessage('uci');
      }),
  );
  expect(engine).toBe('uciok');
  const licence = await page.evaluate(async () => (await fetch('stockfish/Copying.txt')).ok);
  expect(licence).toBe(true);

  // A drill session, offline from the start: pick an opening, learn its first lessons.
  await page.getByRole('link', { name: 'Openings' }).click();
  await page.getByRole('searchbox').fill('Sicilian');
  await page.getByRole('button').filter({ hasText: 'B20' }).first().click();
  await page.getByRole('button', { name: 'Black' }).click();
  await page.getByRole('button', { name: 'Add to my repertoire' }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await page.getByRole('link', { name: 'Start session' }).click();
  await runSession(page, new Map());
  await expect(page.getByTestId('learned')).not.toHaveText('0');
  await expect(page.getByTestId('failed')).toHaveText('0');
});

/** The build's service worker, which the next test changes to make a new version. */
const SW_FILE = new URL('../dist-e2e-pages/sw.js', import.meta.url);
/** Appended to `sw.js` as the new version: it answers "new" when asked its version. */
const NEW_VERSION = `
self.addEventListener('message', (event) => { if (event.data === 'version?') event.source.postMessage('new'); });
`;

/** "new" when the worker controlling the page is the new version, else "old". */
function version(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const worker = navigator.serviceWorker.controller;
        if (!worker) return resolve('none');
        const timer = setTimeout(() => resolve('old'), 1000);
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event.data === 'new') {
            clearTimeout(timer);
            resolve('new');
          }
        });
        worker.postMessage('version?');
      }),
  );
}

/**
 * Updates (DIRECTIVES.md 1.15 §10): a new version installs and waits, the bar "New version —
 * Reload" shows on every load while it waits, the open page keeps the old version, and Reload
 * switches.
 */
test('a new version waits until "Reload" and never switches under an open page', async ({ page }) => {
  const original = readFileSync(SW_FILE, 'utf8');
  const bar = page.getByTestId('update-bar');
  try {
    await page.goto('./');
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
    await controlled(page);
    expect(await version(page)).toBe('old');
    await expect(bar).toHaveCount(0);

    writeFileSync(SW_FILE, original + NEW_VERSION);
    // The reload finds the new worker; it installs and waits, and the bar offers it.
    await page.reload();
    await expect(bar).toHaveText('New version—Reload');
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true);
    expect(await version(page)).toBe('old');

    // Still waiting on the next load: the bar shows again, and nothing has switched.
    await page.reload();
    await expect(bar).toBeVisible();
    expect(await version(page)).toBe('old');

    // Reload activates the new version and reloads the page under it.
    // The click reloads the page: wait for that load, and treat a check cut off by it as not yet.
    const reloaded = page.waitForEvent('load');
    await bar.getByRole('button', { name: 'Reload' }).click();
    await reloaded;
    await expect.poll(() => version(page).catch(() => 'reloading'), { timeout: 15_000 }).toBe('new');
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(false);
  } finally {
    writeFileSync(SW_FILE, original);
  }
});
