# Opening Trainer

An open-source chess opening trainer that tells you what to study next, when to stop, and why each move is played, driven by what you actually face in your own games. `DIRECTIVES.md` is the design document.

**Status:** Phase 1 — Small bundle (pipeline built; the first bundle is built by the GitHub Actions workflow).

## Layout

| Path | What it is |
|---|---|
| `packages/core` | TypeScript, no UI: position keys, ECO graph (later: scheduler, grading) |
| `apps/web` | React + Vite app (empty for now) |
| `tools/pipeline` | Python + DuckDB pipeline that builds the data bundles (see its README) |
| `data/bundles` | Built data bundles |
| `fixtures/` | Golden test cases shared by `core` and the pipeline |
| `docs/` | Shaping documents and implementation plans |

## Commands

Requires Node 24+ and pnpm.

```bash
pnpm install
pnpm test        # all tests
pnpm typecheck
pnpm build
```

## Licence and data

Code: [AGPL-3.0](LICENSE).

ECO opening names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0. See `packages/core/data/eco/SOURCE.md` for the pinned version.

Move statistics and evaluations: Lichess's [games](https://huggingface.co/datasets/Lichess/standard-chess-games) and [evaluations](https://huggingface.co/datasets/Lichess/chess-position-evaluations) datasets, CC0.

Thanks to Lichess and its contributors.
