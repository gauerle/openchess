# Opening Trainer

An open-source chess opening trainer that tells you what to study next, when to stop, and why each move is played, driven by what you actually face in your own games. `DIRECTIVES.md` is the design document.

**Status:** Phase 2 — Drill (Milestone 0). The app picks openings by ECO name, fills in your moves from the bundle, lets you build your lines step by step, and drills them with FSRS; it works offline after the first visit. `.github/workflows/deploy-pages.yml` builds it for GitHub Pages.

## Layout

| Path | What it is |
|---|---|
| `packages/core` | TypeScript, no UI: position keys, ECO graph, opening data, repertoire and lessons, reasons, grading, scheduler (FSRS), sessions |
| `apps/web` | React + Vite app (PWA): openings, repertoire, line builder, drill, settings, backup, About |
| `tools/pipeline` | Python + DuckDB pipeline that builds the data bundles (see its README) |
| `data/bundles` | Built data bundles |
| `data/wikibooks` | Index of the Wikibooks "Chess Opening Theory" pages: title, position, length |
| `fixtures/` | Golden test cases shared by `core` and the pipeline |
| `docs/` | Shaping documents and implementation plans |

## Commands

Requires Node 24+ and pnpm.

```bash
pnpm install
pnpm test        # all tests
pnpm typecheck
pnpm build
pnpm --filter @opening-trainer/web dev   # the app on a local server
pnpm --filter @opening-trainer/web e2e   # Playwright smoke tests (once: pnpm --filter @opening-trainer/web exec playwright install chromium)
```

## Licence and data

Code: [AGPL-3.0](LICENSE).

ECO opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0. See `packages/core/data/eco/SOURCE.md` for the pinned version.

Move statistics and evaluations: Lichess's [games](https://huggingface.co/datasets/Lichess/standard-chess-games) and [evaluations](https://huggingface.co/datasets/Lichess/chess-position-evaluations) datasets, CC0.

Live evaluations: the [Lichess cloud evaluation API](https://lichess.org/api#tag/Analysis), one request at a time.

Thanks to Lichess and its contributors.

Engine: [Stockfish](https://github.com/official-stockfish/Stockfish) 19 (GPL-3.0), by T. Romstad, M. Costalba, J. Kiiski, G. Linscott and other contributors, run in the browser through the lite single-threaded build of [Stockfish.js 19.0.1](https://github.com/nmrugg/stockfish.js/tree/v19.0.1) by Nathan Rugg (© Chess.com, LLC; GPL-3.0), from the `stockfish` npm package; neural network by Chris Bao (sscg13), [nn-61e7af4bb97d](https://tests.stockfishchess.org/nns?network_name=nn-61e7af4bb97d). The app ships its licence as `stockfish/Copying.txt`.

Libraries in the app: [chessground](https://github.com/lichess-org/chessground) and [chessops](https://github.com/niklasf/chessops) (GPL-3.0-or-later; the board's cburnett pieces are by Colin M.L. Burnett, shipped in chessground under its licence, and Lichess credits them GPLv2+), [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), [sql.js](https://github.com/sql-js/sql.js), [React](https://github.com/facebook/react), [Workbox](https://github.com/GoogleChrome/workbox) and [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) (MIT), [Dexie](https://github.com/dexie/Dexie.js) (Apache-2.0). The app's About page lists them with links.

## Credits

Opening explanations: excerpts from the Wikibooks book [Chess Opening Theory](https://en.wikibooks.org/wiki/Chess_Opening_Theory) by its contributors, licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The app fetches each page live from Wikibooks and shows its first sentences, marked as shortened, with the page title, a link to the page, a link to its history (the authors) and the licence. The repository keeps only an index of page titles, positions and wikitext lengths (`data/wikibooks/index.json`), refreshed by hand with `pnpm --filter @opening-trainer/core wikibooks-index`.
