import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves the app under /<repository>/: the Pages workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [
    react(),
    tailwindcss(),
    // Offline use (Task 16): a generated service worker precaches the whole build, so after one
    // visit the app, the bundle (.gz), the Wikibooks index (.json), the sql.js wasm and Stockfish
    // (stockfish/*.js, .wasm, .txt) load without a network. Lichess and Wikibooks requests are not
    // cached here: evaluations are asked again, and excerpts are kept in IndexedDB.
    VitePWA({
      strategies: 'generateSW',
      // A new version waits until you choose "Reload" in the app's bar (DIRECTIVES.md 1.15 §10):
      // nothing switches under an open page. The app registers the worker itself
      // (`virtual:pwa-register/react` in `src/ui/UpdatePrompt.tsx`).
      registerType: 'prompt',
      injectRegister: false,
      // No web app manifest (and so no install to the home screen) before Milestone 0 (1.15).
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{html,js,css,gz,wasm,json,txt}'],
        // The bundle is at most 5 MB (DIRECTIVES.md §9); the default limit is 2 MiB.
        maximumFileSizeToCacheInBytes: 6_000_000,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // Without skipWaiting, this only takes over pages that have no worker yet: the first visit
        // is controlled at once, and a new version still waits.
        clientsClaim: true,
      },
    }),
  ],
  build: {
    // The main chunk holds the vendored ECO TSVs as text (about 400 kB) besides React, chessops and
    // sql.js; 1000 kB leaves room so the warning flags real growth.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    unstubGlobals: true,
  },
});
