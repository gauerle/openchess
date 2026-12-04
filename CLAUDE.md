# CLAUDE.md

`DIRECTIVES.md` is the source of truth for what we build and why. Read the relevant sections before any piece of work. Do not reopen the decisions in §3 unless the founder asks. When code and the directives disagree, fix one of them on purpose and say so.

## Hard rules

- **No AI-generated chess explanations, anywhere** (principle 3, D5). Not in UI text, comments, fixtures or test names. Data-derived sentences only when labelled "from game data".
- `packages/core` stays pure: no UI, no `node:fs`, no `Date.now()` or `Math.random()` in `src/` (the clock comes in as input).
- Position keys come only from `positionKey()` in `packages/core/src/position-key.ts`. The pipeline must match `fixtures/position-keys.json`.
- ECO data is pinned: see `packages/core/data/eco/SOURCE.md`. Update the files and the commit together.
- Ask the founder before any choice the directives don't settle.

## Stack

pnpm workspaces · TypeScript (strict) · Vitest · fast-check · chessops. Later (not yet installed): ts-fsrs, React PWA with chessground, Tailwind, sql.js, Dexie, Stockfish WASM; Python + DuckDB pipeline. See §10.

## Layout

| Path | What |
|---|---|
| `packages/core` | Position keys, SAN replay, ECO parser and graph (`src/`), vendored ECO data (`data/eco/`), tests (`test/`) |
| `apps/web` | React + Vite app (empty shell) |
| `tools/pipeline` | Python + DuckDB bundle builder (empty until Phase 1) |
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
```

## How we work (§14)

- Solo, day by day. Each piece of work starts from `DIRECTIVES.md`.
- Shape before building: `/shaping` for each phase, `/breadboarding` to map screens and logic, `writing-plans` to turn a phase into steps. Show the plan before writing code.
- Test first in `core` (`/tdd`), with property-based tests (fast-check) for invariants: replaying the log always gives the same state; normalising a position key twice changes nothing; reach probabilities are consistent across transpositions.
- Simulate before changing scheduling rules: any change to §5 needs a simulator comparison.
- End-to-end: one Playwright smoke test of a full drill, added at Milestone 0.
- Prove it works before calling it done (`verification-before-completion`): run the tests and show the output. Debug from the root cause (`systematic-debugging`).
- Small changes: one feature per branch, short pull requests, one commit per step. Keep this file in step with `DIRECTIVES.md`.
