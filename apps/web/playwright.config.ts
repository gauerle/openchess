import { defineConfig, devices } from '@playwright/test';

const PORT = 4180;
/** The Pages build (base /openchess/) for the service-worker test, on its own port and folder. */
const PAGES_PORT = 4181;
const PAGES_DIR = 'dist-e2e-pages';

/**
 * The smoke test (DIRECTIVES.md §14): copies Stockfish into `public/`, builds the app with base
 * `/` and serves the build with `vite preview`. Service workers are blocked there, so the test's
 * `context.route` sees every request. The `offline-sw` project serves a second build with base
 * `/openchess/` (as on GitHub Pages) into its own folder, with service workers allowed, to check
 * the offline start. The Pages build (BASE_PATH=/openchess/) in the Pages workflow runs after
 * these, since the first one writes `dist`. The browser is downloaded once by
 * `pnpm --filter @opening-trainer/web exec playwright install chromium`.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testMatch: 'drill.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PORT}`, serviceWorkers: 'block' },
    },
    {
      name: 'offline-sw',
      testMatch: 'offline.spec.ts',
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PAGES_PORT}/openchess/`, serviceWorkers: 'allow' },
    },
  ],
  webServer: [
    {
      command: `node scripts/copy-stockfish.mjs && vite build && vite preview --port ${PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { BASE_PATH: '/' },
    },
    {
      command: `node scripts/copy-stockfish.mjs && vite build --outDir ${PAGES_DIR} && vite preview --outDir ${PAGES_DIR} --port ${PAGES_PORT} --strictPort --bypass-lock`,
      url: `http://localhost:${PAGES_PORT}/openchess/`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { BASE_PATH: '/openchess/' },
    },
  ],
});
