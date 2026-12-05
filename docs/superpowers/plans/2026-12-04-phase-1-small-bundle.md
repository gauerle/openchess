# Phase 1 — Small Bundle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `tools/pipeline` builds `data/bundles/2025-09-800-rapid.sqlite.gz`: move counts, results and evaluations for rapid games by 800–999 players in September 2025, for positions on or near the ECO tree. The file is at most 5 MB, deterministic and checked into the repository.

**Architecture:** A Python 3.12 package `opening_pipeline` with one module per step. `sample` filters remote Parquet with DuckDB into a local cache, `count` replays games with python-chess and counts in-scope moves, `evals` extracts the best evaluation per in-scope key into a cache, and `bundle` writes gzip-compressed SQLite. `build` runs the steps in order from `pipeline.toml`. Keys are python-chess `board.epd()`, pinned to `core` by the shared fixtures and the ECO golden numbers.

**Tech Stack:** Python 3.12 (Homebrew), venv + pip, `duckdb` (Python package), `chess` (python-chess), `pytest`, SQLite (stdlib), gzip (stdlib).

**Spec:** `docs/shaping/phase-1.md` (selected shape P = G-C + E-C) and `DIRECTIVES.md` §4.1, §4.4, §9, §11.

## Global Constraints

- Build parameters (all in `tools/pipeline/pipeline.toml`): `month = "2025-09"`, `rating_band = [800, 1000]` (lower inclusive, upper exclusive), `time_control = "rapid"`, `sample_games = 0` (0 = every matching game in the month, about 1.17 M; founder's decision after F7), `plies_past_eco = 8`, `max_bundle_bytes = 5000000`.
- Rapid = estimated seconds `base + 40 × increment` in `[480, 1500)`; `TimeControl` values that don't parse (e.g. `-`) are excluded.
- Position key = python-chess `board.epd()` (default `en_passant="legal"`). It must equal every `key` in `fixtures/position-keys.json`.
- ECO input = `packages/core/data/eco/*.tsv`; never a copy.
- The bundle contains no usernames, game links, dates or other per-game data. It holds only aggregate counts, keys, moves and evaluations.
- Same inputs → byte-identical `.sqlite.gz` (rows in key order, gzip `mtime=0`, no timestamps in `meta`).
- Credit in `meta` and docs: "Lichess games and evaluations datasets (CC0); ECO names from lichess-org/chess-openings (CC0)".
- The real build runs only on GitHub Actions (founder's decision, 2026-12-05): the founder's Mac never downloads the month or the evaluations. Local runs use small fixture files only.
- No AI-generated chess explanations (principle 3). Test data uses move sequences only.
- One commit per task on branch `phase-1`, created from `phase-0`. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Run each task's verification and show its output before committing.

## Review Focus

1. Movetext with `{...}` comments (clock and eval), NAGs (`$1`), `1...` black move numbers and result tokens (`1-0`, `0-1`, `1/2-1/2`, `*`) yields only the SAN moves. Test in Task 4.
2. A game whose SAN cannot be replayed (corrupt row) is skipped and counted in `meta.games_skipped`; the build does not crash. Test in Task 5.
3. A missing (`NULL`) Elo never counts as in band. Test in Task 6.
4. A game that reaches the same position twice (pieces out and back) counts once for that position and once per move. Test in Task 5.
5. An evaluation row with `cp` NULL and `mate` set, and a position with no evaluation at all, are both stored correctly (`eval_cp` NULL / all eval columns NULL). Test in Task 7.

## File map

```
tools/pipeline/
  README.md                  (rewrite: setup, build, test, sources)
  pyproject.toml             pytest config only: [tool.pytest.ini_options] pythonpath = ["."], testpaths = ["tests"]
  requirements.txt           exact pins (pip freeze)
  pipeline.toml              build parameters
  opening_pipeline/
    __init__.py
    config.py      BuildConfig, load_config
    keys.py        position_key
    eco.py         EcoLine, load_eco_lines, EcoTree, build_eco_tree
    movetext.py    sans_from_movetext
    timecontrol.py time_control_category
    count.py       MoveCount, PositionCount, Counts, count_games
    sample.py      sample_games (DuckDB over hf://)
    evals.py       Eval, best_evals (DuckDB)
    bundle.py      SCHEMA_VERSION, write_bundle, BundleStats
    build.py       main()
  tests/ test_keys.py test_eco.py test_movetext.py test_timecontrol.py test_count.py
         test_sample.py test_evals.py test_bundle.py test_built_bundle.py
  cache/           (gitignored) filtered games and eval extracts
data/bundles/2025-09-800-rapid.sqlite.gz
docs/shaping/phase-1.md  (spike results added in Task 1)
```

---

### Task 1: Python project and spikes

**Files:** Create `tools/pipeline/{pyproject.toml, requirements.txt, opening_pipeline/__init__.py, spike/measure.py}`; modify `.gitignore` (add `tools/pipeline/cache/`), `docs/shaping/phase-1.md`.

- [ ] **Step 1:** `git switch -c phase-1` (from `phase-0`). `/opt/homebrew/bin/python3.12 -m venv tools/pipeline/.venv`, then `.venv/bin/pip install duckdb chess pytest` and `pip freeze > requirements.txt`.
- [ ] **Step 2:** Write `spike/measure.py`, which uses DuckDB `hf://datasets/Lichess/...` paths, reads only needed columns, and prints:
  - **S1** from the first games file of 2025-09: total games, rapid games, rapid games with at least one player in 800–999. From these, the number of files and GB needed for 1,500,000 games.
  - **S2** from evaluations: whether `fen` is sorted within and across files (row-group min/max from `parquet_metadata`), and the time and bytes to scan one file's `fen` column for 1,000 keys. From these, an estimate for the full scan.
  - **S3** a `chess.Board(fen).epd()` round-trip on 10,000 evaluation FENs with an en passant square. The count that change must be 0; if not, stop and ask (the join would miss positions).
- [ ] **Step 3: Verify:** `python spike/measure.py` runs and prints S1–S3. Add the numbers to the "Facts found" table in `docs/shaping/phase-1.md`. Resolve the P6 ⚠️, or stop and ask if the games estimate is over **25 GB** or the evaluations scan is over **25 GB**.
- [ ] **Step 4: Commit** `chore(pipeline): Python project and data spikes`.

### Task 2: Position keys match `core`

**Files:** Create `opening_pipeline/keys.py`; test `tests/test_keys.py`.

**Interfaces:** Produces `position_key(board: chess.Board) -> str`.

- [ ] **Step 1: Failing test:** `test_matches_core_fixtures` parametrised over `fixtures/position-keys.json` (path from `Path(__file__).parents[3]`): `position_key(chess.Board(case["fen"])) == case["key"]`. Also `test_start_position`: `position_key(chess.Board()) == "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"`.
- [ ] **Step 2:** Run `pytest tests/test_keys.py`. Expected: FAIL, `ModuleNotFoundError`.
- [ ] **Step 3:** Implement as `board.epd()`.
- [ ] **Step 4: Verify:** all 8 pass. If a fixture fails (e.g. castling clean-up), fix the Python side to match. The fixture is the contract.
- [ ] **Step 5: Commit** `feat(pipeline): position keys matching core fixtures`.

### Task 3: ECO tree from the vendored files

**Files:** Create `opening_pipeline/eco.py`; test `tests/test_eco.py`.

**Interfaces:**
- Consumes: `position_key`.
- Produces: `EcoLine(eco: str, name: str, sans: tuple[str, ...], file: str, line: int)` (frozen dataclass); `load_eco_lines(eco_dir: Path) -> list[EcoLine]` (strips move numbers; header must be `eco\tname\tpgn`); `EcoTree(keys: frozenset[str], parents: dict[str, frozenset[str]])`; `build_eco_tree(lines) -> EcoTree` (start position included).

- [ ] **Step 1: Failing tests:** `test_loads_3865_lines`; `test_tree_matches_core`: `len(tree.keys) == 7983` and `sum(len(p) >= 2 for p in tree.parents.values()) == 198` (core's golden values); `test_transposition_is_one_key`: the keys after `e3 e5 c4` and `c4 e5 e3` are equal and in `tree.keys`.
- [ ] **Step 2:** Run. Expected: FAIL, import error.
- [ ] **Step 3:** Implement, using `board.push_san` on each line.
- [ ] **Step 4: Verify:** pass. A mismatch with 7,983/198 means the key rules differ: stop and debug at the root cause.
- [ ] **Step 5: Commit** `feat(pipeline): ECO tree from core's vendored lines`.

### Task 4: Movetext and time-control parsing

**Files:** Create `opening_pipeline/movetext.py`, `opening_pipeline/timecontrol.py`; tests `tests/test_movetext.py`, `tests/test_timecontrol.py`.

**Interfaces:** `sans_from_movetext(movetext: str) -> list[str]`; `time_control_category(tc: str) -> str | None` returning `"ultrabullet" | "bullet" | "blitz" | "rapid" | "classical"`.

- [ ] **Step 1: Failing tests:**
  - `sans_from_movetext('1. e4 { [%clk 0:10:00] } 1... c5 { [%eval 0.3] [%clk 0:09:58] } 2. Nf3 $1 d6 1-0') == ['e4', 'c5', 'Nf3', 'd6']`; the same for `0-1`, `1/2-1/2`, `*`, and `''` → `[]` (Review Focus 1).
  - `time_control_category`: `'600+0'` → `rapid`, `'480+0'` → `rapid`, `'300+3'` → `blitz` (420 s), `'900+10'` → `rapid` (1300 s), `'1500+0'` → `classical`, `'60+0'` → `bullet`, `'15+0'` → `ultrabullet`, `'-'` → `None`, `'abc'` → `None`.
- [ ] **Step 2:** Run. Expected: FAIL, import errors.
- [ ] **Step 3:** Implement. Comments with a non-greedy `\{[^}]*\}` removal; drop tokens matching move numbers `^\d+\.+$`, NAGs `^\$\d+$`, and results. Thresholds 30/180/480/1500.
- [ ] **Step 4: Verify:** pass.
- [ ] **Step 5: Commit** `feat(pipeline): movetext and time-control parsing`.

### Task 5: Replay and count

**Files:** Create `opening_pipeline/count.py`; test `tests/test_count.py`.

**Interfaces:**
- Consumes: `position_key`, `EcoTree`, `sans_from_movetext`.
- Produces:
  - `GameRow(white_elo: int | None, black_elo: int | None, result: str, movetext: str)`
  - `MoveCount(from_key, uci, san, to_key, games, white, draws, black)` and `Counts(positions: dict[str, int], moves: dict[tuple[str, str], MoveCount], games_used: int, games_skipped: int)`
  - `count_games(games: Iterable[GameRow], tree: EcoTree, band: tuple[int, int], plies_past_eco: int) -> Counts`

Rules (from the shaping doc, P5):
- Walk each game from the start. `distance` = plies since the last position in `tree.keys` (0 on the tree). Stop at the first position with `distance > plies_past_eco`.
- `positions[key] += 1` once per game for every in-scope position reached.
- Move P→Q is counted once per game when P and Q are both in scope and the mover's Elo is in `[band[0], band[1])`. `None` is never in band. `san` is python-chess `board.san(move)`.
- Results: `1-0` → white, `0-1` → black, `1/2-1/2` → draws; other results add to `games` only.
- A SAN that fails to parse: count the game in `games_skipped`, contribute nothing from it, and continue.

- [ ] **Step 1: Failing tests** (tree built from two synthetic `EcoLine`s, `1. e4 e5` and `1. d4 d5`; band `(800, 1000)`):
  - `test_counts_in_band_moves_with_results`: two games `1. e4 e5 2. Nf3`, white 900 / black 1200, results `1-0` and `1/2-1/2` → move `(start, e2e4)` has `games=2, white=1, draws=1`; move `(after e4, e7e5)` is absent (black out of band); `positions[start] == 2`.
  - `test_scope_stops_past_eco`: with `plies_past_eco=2`, game `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6`: positions up to `Nc6` (2 plies past the `e5` leaf) are counted, `Bb5` is not, and no move into it exists.
  - `test_repeated_position_counts_once_per_game` (Review Focus 4): game `1. e4 e5 2. Nf3 Nf6 3. Ng1 Ng8 4. Nf3`, white 900, with `plies_past_eco=8` → `positions[after e5] == 1` and move `g1f3` from it has `games == 1`.
  - `test_unparseable_game_is_skipped` (Review Focus 2): a game `1. e4 e5 2. Ke3` alongside a good game → `games_skipped == 1`, `games_used == 1`, and counts equal those of the good game alone.
  - `test_missing_elo_is_not_in_band`: white `None` → no moves by white are counted.
- [ ] **Step 2:** Run. Expected: FAIL, import error.
- [ ] **Step 3:** Implement `count_games` with the rules above.
- [ ] **Step 4: Verify:** pass.
- [ ] **Step 5: Commit** `feat(pipeline): replay games and count in-scope moves`.

### Task 6: Sample from the games dataset

**Files:** Create `opening_pipeline/config.py`, `opening_pipeline/sample.py`, `pipeline.toml`; test `tests/test_sample.py`.

**Interfaces:**
- `BuildConfig` (frozen dataclass with the Global Constraints fields) and `load_config(path: Path) -> BuildConfig` (stdlib `tomllib`).
- `sample_games(files: Sequence[str], config: BuildConfig, out: Path) -> int`: for each file in the given order, select `WhiteElo, BlackElo, Result, movetext` where the time control is in the category (SQL version of Task 4's rule, using `TRY_CAST`) and at least one Elo is in the band, ordered by `file_row_number`. Append rows until `config.sample_games` is reached (`0` = no limit, read every file). Writes Parquet to `out` and returns the row count.
- `month_files(month: str) -> list[str]`: the `hf://datasets/Lichess/standard-chess-games/data/year=YYYY/month=MM/train-*.parquet` paths, sorted by name, listed with DuckDB's `glob()`.

- [ ] **Step 1: Failing tests** on two small local Parquet files written in the test with DuckDB (`COPY ... TO`):
  - `test_filters_band_and_time_control`: rows with Elos 850/1500 rapid (kept), 1500/1600 rapid (dropped), 850/900 blitz (dropped), NULL/1500 rapid (dropped, Review Focus 3), 900/`-` correspondence (dropped).
  - `test_takes_first_n_in_file_order`: with `sample_games=3` over two files of 2 matching rows each → the 2 rows of file 1 then the first row of file 2, in that order.
  - `test_zero_means_every_matching_game`: with `sample_games=0` → all 4 rows.
  - `test_output_has_no_personal_columns`: the output Parquet has exactly the columns `WhiteElo, BlackElo, Result, movetext`.
- [ ] **Step 2:** Run. Expected: FAIL, import error.
- [ ] **Step 3:** Implement `config.py`, `sample.py`, `pipeline.toml`.
- [ ] **Step 4: Verify:** pass.
- [ ] **Step 5: Commit** `feat(pipeline): deterministic game sample with DuckDB`.

### Task 7: Evaluations extract

**Files:** Create `opening_pipeline/evals.py`; test `tests/test_evals.py`.

**Interfaces:** `Eval(cp: int | None, mate: int | None, depth: int)`; `best_evals(keys: Iterable[str], sources: Sequence[str], cache: Path) -> dict[str, Eval]`. Collects candidate rows whose FEN fields 1, 2 and 4 (pieces, side to move, en passant) match a key in `keys`, re-keys each with `chess.Board(fen).epd()`, and keeps those whose re-keyed value is in `keys` (Lichess leaves impossible castling rights in place, F9). Then picks one row per key: highest `depth`, then highest `knodes`, then smallest `line` (a deterministic tie-break). The result is cached at `cache` (Parquet) keyed by a SHA-256 of the sorted keys and the source list; a second call with the same inputs reads the cache only. The scan strategy follows the Task 1 S2 result.

- [ ] **Step 1: Failing tests** on a local Parquet fixture:
  - `test_picks_deepest_then_most_nodes`.
  - `test_mate_score_and_missing_position` (Review Focus 5): a mate row → `Eval(cp=None, mate=-4, depth=…)`; a key absent from the source is absent from the result.
  - `test_matches_uncleaned_castling_rights`: a source row `r3k2r/8/8/8/8/8/8/R3K3 w KQkq -` matches the key `r3k2r/8/8/8/8/8/8/R3K3 w Qkq -`.
  - `test_second_call_uses_cache`: after the first call, delete the source file; the second call with the same keys returns the same dict.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4: Verify:** pass.
- [ ] **Step 5: Commit** `feat(pipeline): best evaluation per in-scope position`.

### Task 8: Bundle writer

**Files:** Create `opening_pipeline/bundle.py`; test `tests/test_bundle.py`.

**Interfaces:**
- `SCHEMA_VERSION = 1`; the schema exactly as in `docs/shaping/phase-1.md`.
- `BundleStats(min_position_games: int, positions: int, moves: int, bytes: int)`
- `write_bundle(counts: Counts, evals: dict[str, Eval], meta: dict[str, str], out: Path, max_bytes: int) -> BundleStats`: tries `min_position_games` in `1, 2, 3, 5, 8, 13, 21, 34, 50` and keeps the first whose gzip size is ≤ `max_bytes`. It drops positions below the threshold and every move touching them. Rows are inserted in key order, then `VACUUM`, then gzip with `mtime=0`. `meta` gets `schema_version` and `min_position_games` added. Raises `ValueError` if even 50 does not fit.

- [ ] **Step 1: Failing tests** with a small synthetic `Counts`:
  - `test_schema_and_meta`: open the gunzipped file; table and column names match the shaping doc; `meta.schema_version == '1'`.
  - `test_every_move_end_is_a_position`: no `moves.from_key` or `to_key` missing from `positions`.
  - `test_deterministic_bytes`: writing twice gives identical bytes.
  - `test_raises_threshold_to_fit`: with `max_bytes` set just below the size at threshold 1, the stats show a threshold above 1 and the file fits.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement with stdlib `sqlite3` and `gzip`.
- [ ] **Step 4: Verify:** pass.
- [ ] **Step 5: Commit** `feat(pipeline): deterministic gzip SQLite bundle writer`.

### Task 9: Build the first bundle on GitHub Actions

**Files:** Create `opening_pipeline/build.py`, `tests/test_built_bundle.py`, `.github/workflows/build-bundle.yml`; rewrite `tools/pipeline/README.md`; modify `CLAUDE.md` (pipeline commands, bundle path, how to run the workflow), `README.md` (data credits). The bundle `data/bundles/2025-09-800-rapid.sqlite.gz` is committed by the workflow.

**Interfaces:**
- `python -m opening_pipeline.build --config pipeline.toml [--cache DIR]` runs config → `month_files` → `sample_games` (cached) → `build_eco_tree` → `count_games` (multiprocessing over the runner's cores, merged deterministically) → `best_evals` (cached) → `write_bundle`, printing each step's counts and timings.
- Workflow `build-bundle.yml`: trigger `workflow_dispatch` only, `ubuntu-latest`, `permissions: contents: write`, 6 h timeout. Steps: checkout → Python 3.12 → `pip install -r requirements.txt` → `pytest` → `actions/cache` on `tools/pipeline/cache` keyed by a hash of `pipeline.toml` → build → build again from cache and `cmp` the two bundles → `pytest tests/test_built_bundle.py` → commit the bundle to the branch the workflow ran on (`github-actions[bot]`, message with the build summary) → upload the build log as an artifact.

- [ ] **Step 1: Failing test** `tests/test_built_bundle.py` (golden, skipped with a clear reason if the bundle file is absent):
  - size ≤ 5,000,000 bytes; `meta` has `month=2025-09`, `rating_band=800-1000`, `time_control=rapid`, `plies_past_eco=8`, `schema_version=1`, `games_used`, `games_skipped`, and the credit line;
  - the start position is present, and its `games` equals `meta.games_used`;
  - every key in `positions` round-trips through `chess.Board(key).epd()` unchanged;
  - no personal data, checked structurally: `meta` has only the expected keys; every `moves.uci` matches `^[a-h][1-8][a-h][1-8][qrbn]?$`; every `moves.san` equals `board.san(move)` replayed from `from_key`, and the move leads to `to_key`. No other text columns exist;
  - the share of positions with an evaluation is printed, and must be > 0.
- [ ] **Step 2:** Run locally. Expected: SKIPPED (bundle absent).
- [ ] **Step 3:** Implement `build.py` and the workflow. Local smoke test: run `build.py` against the Task 6/7 fixture Parquet files (a `--games`/`--evals` override for local sources) and check that it writes a bundle that passes `test_built_bundle.py` checks other than the `meta` values.
- [ ] **Step 4:** Update the READMEs and `CLAUDE.md`. Commit `feat(pipeline): bundle build and GitHub Actions workflow`.
- [ ] **Step 5 (founder):** Create a public GitHub repository, push `phase-1`, and run the "Build bundle" workflow on it.
- [ ] **Step 6: Verify:** pull the bot's commit; locally `pytest` (the golden test is now active) and `pnpm test` pass; report the workflow's summary (games used and skipped, positions, moves, evaluation coverage, threshold, size, run time).
