import { defineConfig, devices } from '@playwright/test';

const PORT = 4180;

/**
 * The smoke test (DIRECTIVES.md §14): copies Stockfish into `public/`, builds the app with base
 * `/` and serves the build with `vite preview`. The Pages build (BASE_PATH=/openchess/) runs after
 * it in the Pages workflow, since both write `dist`. The browser is downloaded once by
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
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `node scripts/copy-stockfish.mjs && vite build && vite preview --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { BASE_PATH: '/' },
  },
});
