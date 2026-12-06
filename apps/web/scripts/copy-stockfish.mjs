// Copies the lite single-threaded Stockfish build (JS + WASM) from the `stockfish` package into
// public/stockfish/, where Vite serves it and copies it into dist/ (DIRECTIVES.md §10). Its licence
// goes with it (DIRECTIVES.md §11: ship Stockfish's licence and source link). Run before dev, build
// and the Playwright tests (predev, prebuild, pree2e); public/stockfish/ is not committed.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const packageDir = dirname(require.resolve('stockfish/package.json'));
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'stockfish');

const files = [
  ['bin/stockfish-19-lite-single.js', 'stockfish-19-lite-single.js'],
  ['bin/stockfish-19-lite-single.wasm', 'stockfish-19-lite-single.wasm'],
  ['Copying.txt', 'Copying.txt'],
];

mkdirSync(target, { recursive: true });
for (const [from, to] of files) copyFileSync(join(packageDir, from), join(target, to));
console.log(`Copied Stockfish (${files.map(([, to]) => to).join(', ')}) into ${target}`);
