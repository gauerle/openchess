# Pipeline

Offline Python + DuckDB build of the data bundles (`DIRECTIVES.md` §9). It reads Lichess's CC0 datasets on Hugging Face and writes one gzip-compressed SQLite file per month, rating band and time control. Each file holds move counts and results for positions on or near the ECO tree, plus engine evaluations.

Design: `docs/shaping/phase-1.md`. Plan: `docs/superpowers/plans/2026-12-04-phase-1-small-bundle.md`.

## Setup (local, for tests)

```bash
cd tools/pipeline
/opt/homebrew/bin/python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/pytest
```

The tests use small fixture files only; nothing is downloaded.

## Building a bundle

The real build downloads about 62.5 GB of games and 44 GB of evaluations, one whole file at a time, deleting each after use (`fetch.py`), so it runs on GitHub Actions, not locally. In the repository on GitHub, go to **Actions**, choose **Build bundle**, then **Run workflow**, and pick the branch. The workflow:

1. runs the tests,
2. builds the bundle with `python -m opening_pipeline.build --config pipeline.toml`,
3. rebuilds it from the cache and checks the bytes are identical,
4. runs the golden test `tests/test_built_bundle.py`,
5. commits `data/bundles/<month>-<band>-<time control>.sqlite.gz` to that branch.

Optional: add a read-only Hugging Face token as the repository secret `HF_TOKEN` to avoid anonymous rate limits.

Parameters live in `pipeline.toml`. Locally you can run the same code on your own small files: `python -m opening_pipeline.build --games 'dir/*.parquet' --evals 'dir/*.parquet' --out /tmp/b.sqlite.gz`.

## Modules

| Module | Step |
|---|---|
| `keys.py` | Position keys, the same as `core` (checked against `fixtures/position-keys.json`) |
| `eco.py` | ECO tree from `packages/core/data/eco` (7,983 positions, as in `core`) |
| `fetch.py` | Whole-file downloads from Hugging Face, one at a time (DuckDB's range reads over `hf://` hit the rate limit) |
| `sample.py` | DuckDB filter by time control and rating band; keeps only Elos, result and moves |
| `count.py` | Replays games; counts positions and in-band moves up to 8 plies past the ECO tree |
| `evals.py` | Best evaluation per position (deepest, then most nodes, then the line best for the side to move: the dataset stores one row per line) |
| `bundle.py` | SQLite schema v1, deterministic gzip, at most 5 MB |
| `build.py` | Runs the steps in order |

## Research analyses (`research/`)

One-off analyses over the same cached game sample, kept outside `opening_pipeline/` so they do not change the bundle's cache key. They import from `opening_pipeline` and write tables and numbers only.

`research/practical_eval.py` answers PE-Q1 to PE-Q6 of `docs/shaping/spike-practical-evaluation.md`: evaluation coverage in analysed games, the fitted score-vs-evaluation curve against Lichess's, the blend of observed and expected score, and the stop rule's target and floor, all on an 80/20 split of the games by row. On GitHub: **Actions → Research: practical evaluation → Run workflow**, on a branch where **Build bundle** has run. It restores the latest pipeline cache read-only, runs the tests and the analysis, adds `report.md` to the run summary and uploads `report.md` and `results.json` as the `practical-eval` artifact. It commits nothing and downloads nothing from Hugging Face.

Locally, on fixture files only:

```bash
python -m research.practical_eval --games 'dir/games-*.parquet' \
  --bundle ../../data/bundles/2025-09-800-rapid.sqlite.gz --out research-out
```

## Sources

- Games: [Lichess/standard-chess-games](https://huggingface.co/datasets/Lichess/standard-chess-games), CC0.
- Evaluations: [Lichess/chess-position-evaluations](https://huggingface.co/datasets/Lichess/chess-position-evaluations), CC0.
- ECO names: [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings), CC0.

Thanks to Lichess and its contributors. The bundle keeps no usernames, game links or dates, only totals per position and move.
