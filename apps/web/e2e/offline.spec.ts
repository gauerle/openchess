import { expect, test, type Response } from '@playwright/test';
import { runSession } from './helpers';

/**
 * The service worker (project `offline-sw`: the Pages build under /openchess/, service workers
 * allowed): after one visit, a reload with no network starts the app from its cache, the bundle
 * loads, Stockfish starts and a drill session runs.
 */
test('after one visit, the app, the bundle, Stockfish and a session work offline', async ({ page, context }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByText(/\(from game data\)$/).first()).toBeVisible();
  // The service worker has installed (its precache is complete) and controls the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
    }
  });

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
