import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves the app under /<repository>/: the Pages workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss()],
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
