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
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      // No web app manifest (and so no install prompt) until the app has icons.
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{html,js,css,gz,wasm,json,txt}'],
        // The bundle is at most 5 MB (DIRECTIVES.md §9); the default limit is 2 MiB.
        maximumFileSizeToCacheInBytes: 6_000_000,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // A new version takes over as soon as it is installed (it is not kept waiting until every
        // tab of the app is closed); an open page keeps running the files it has loaded, and the
        // next visit runs the new version.
        skipWaiting: true,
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
    include: ['src/**/*.test.ts'],
    unstubGlobals: true,
  },
});
