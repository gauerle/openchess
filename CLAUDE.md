# CLAUDE.md

`DIRECTIVES.md` is the source of truth for what we build and why. Read the relevant sections before any piece of work. Do not reopen the decisions in §3 unless the founder asks. When code and the directives disagree, fix one of them on purpose and say so.

## Hard rules

- **No AI-generated chess explanations, anywhere** (principle 3, D5). Not in UI text, comments, fixtures or test names. Data-derived sentences only when labelled "from game data".
- `packages/core` stays pure: no UI, no `node:fs`, no `Date.now()` or `Math.random()` in `src/` (the clock comes in as input).
- Position keys come only from `positionKey()` in `packages/core/src/position-key.ts`; the pipeline's `position_key()` (`board.epd()`) must match `fixtures/position-keys.json` and core's ECO golden numbers.
- Bundles hold only totals per position and move: no usernames, game links or dates.
- ECO data is pinned: see `packages/core/data/eco/SOURCE.md`. Update the files and the commit together.
- Ask the founder before any choice the directives don't settle.

## Stack

pnpm workspaces · TypeScript (strict) · Vitest · fast-check · chessops. Pipeline: Python 3.12 venv, DuckDB, python-chess, pytest. Phase 2 adds: ts-fsrs, React PWA (vite-plugin-pwa, Workbox `generateSW`) with chessground, Tailwind, sql.js, Dexie, Stockfish WASM (`stockfish` npm package 19, lite single-threaded, copied into `public/stockfish/` by `apps/web/scripts/copy-stockfish.mjs`), Playwright; `tsx` runs core's scripts. See §10.

## Layout

| Path | What |
|---|---|
| `packages/core` | Position keys, SAN replay, ECO parser and graph, repertoire, lessons, grading, scheduler, sessions (`src/`), vendored ECO data (`data/eco/`), tests (`test/`), the Wikibooks index script (`scripts/`), spike analyses (`scripts/research/`) |
| `apps/web` | React + Vite PWA: openings, repertoire, line builder, drill, settings, backup, About (`src/`); Playwright smoke tests (`e2e/`) |
| `tools/pipeline` | Python 3.12 + DuckDB bundle builder (`opening_pipeline/`, tests in `tests/`, parameters in `pipeline.toml`); one-off research analyses (`research/`) and Phase 1 data spikes (`spike/`) |
| `data/bundles/` | Built bundles (gzip SQLite, ≤ 5 MB), committed by the "Build bundle" workflow |
| `data/wikibooks/` | Wikibooks page index (`index.json`: title, position key, length), committed; refreshed by hand with the `wikibooks-index` script |
| `.github/workflows/` | `build-bundle.yml`: the real bundle build, run by hand on GitHub Actions; `deploy-pages.yml`: tests and deploys `apps/web` to GitHub Pages (under `/openchess/`) |
| `fixtures/` | Golden cases shared by `core` and the pipeline |
| `docs/shaping/`, `docs/superpowers/plans/` | Shaping docs and implementation plans per phase |

## Commands

```bash
pnpm install
pnpm test                                  # all packages
pnpm typecheck
pnpm build
pnpm --filter @opening-trainer/core test   # core only
FC_SEED=42 pnpm --filter @opening-trainer/core test   # property tests with another seed (default 20261203)
pnpm --filter @opening-trainer/web dev
pnpm --filter @opening-trainer/web e2e    # Playwright smoke tests: the drill (base /) and the offline start and the update bar (base /openchess/, service worker); needs: pnpm --filter @opening-trainer/web exec playwright install chromium, run once by the founder
pnpm --filter @opening-trainer/core wikibooks-index   # refresh data/wikibooks/index.json from the Wikibooks API (by hand)
cd tools/pipeline && .venv/bin/pytest                # pipeline tests (fixtures only, no downloads)
```

The real bundle build downloads ~107 GB (one file at a time) and runs only on GitHub Actions (Actions → Build bundle). Never run it locally against Hugging Face.

## How we work (§14)

- Solo, day by day. Each piece of work starts from `DIRECTIVES.md`.
- Shape before building: `/shaping` for each phase, `/breadboarding` to map screens and logic, `writing-plans` to turn a phase into steps. Show the plan before writing code.
- Test first in `core` (`/tdd`), with property-based tests (fast-check) for invariants: replaying the log always gives the same state; normalising a position key twice changes nothing; reach probabilities are consistent across transpositions.
- Simulate before changing scheduling rules: any change to §5 needs a simulator comparison.
- End-to-end: one Playwright smoke test of a full drill, added at Milestone 0.
- Prove it works before calling it done (`verification-before-completion`): run the tests and show the output. Debug from the root cause (`systematic-debugging`).
- Small changes: one feature per branch, short pull requests, one commit per step. Keep this file in step with `DIRECTIVES.md`.
