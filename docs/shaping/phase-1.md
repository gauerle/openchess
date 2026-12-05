# Phase 1 — Small bundle: Shaping

Source of truth: `DIRECTIVES.md` v1.1 (§4.1, §4.4, §9, §10, §11, §12 Milestone 0, §13). §3 decisions are not reopened here.

## Frame

### Source

> §13 Phase 1. Small bundle — First small bundle from the pipeline (one month, one band, one time control)
>
> §12 Milestone 0 — your moves are filled in from a small bundle checked into the repository (one sampled month, one rating band, one time control)

### Problem
- `core` can name positions (ECO graph) but knows nothing about how often moves are played or how good they are.
- Phase 2 (drill) needs move frequencies at the founder's level and evaluations to fill in "my move" and to choose opponent replies.

### Outcome
- `tools/pipeline` builds, offline and repeatably, one compressed SQLite bundle from Lichess's CC0 datasets: move counts and results for one month, one rating band, one time control, plus engine evaluations, restricted to positions near the ECO tree.
- The bundle is checked into the repository, is at most 5 MB compressed, and its position keys are exactly the keys `core` produces.

## Facts found (spikes, 2026-12-04)

| # | Fact | Source |
|---|------|--------|
| F1 | Games dataset is hive-partitioned `data/year=YYYY/month=MM/train-*.parquet`; latest month available is **2025-09** (62 files, 62.5 GB); about 1 GB per file | HF API tree |
| F2 | Game columns: `Event, Site, White, Black, Result, WhiteTitle, BlackTitle, WhiteElo, BlackElo, WhiteRatingDiff, BlackRatingDiff, UTCDate, UTCTime, ECO, Opening, Termination, TimeControl, movetext`. `movetext` is SAN with `%clk` (and sometimes `%eval`) comments. Rows carry **usernames and game URLs** | HF first-rows, dataset card |
| F3 | Evaluations dataset: 1,003,347,246 rows (416 M distinct positions), 44 GB download; columns `fen, line, depth, knodes, cp, mate`; several rows per position (different depths) | HF info, dataset card |
| F4 | Evaluation `fen` is 4 fields (pieces, side, castling, en passant). Sample positions with an en passant square round-trip unchanged through `core`'s `normaliseKey`, so Lichess appears to use the same "legal capture only" rule → join on the exact key string | HF filter API + `normaliseKey` probe |
| F5 | Founder's machine: Python 3.12.13 (Homebrew) available, system Python 3.9.6; DuckDB CLI and `uv` not installed; 121 GB free disk | local check |
| F7 | **S1:** one 2025-09 games file has 1,404,031 games, 205,961 rapid, **18,824 rapid with a player rated 800–999 (1.3%)**. The columns needed cost 0.92 GB per file. 1,500,000 such games would need about **80 files (≈ 74 GB)**, more than the month's 62 files; the whole month holds about 1.17 M | `spike/measure.py` (2026-12-05) |
| F8 | **S2:** evaluation files are **not sorted by `fen`** (row-group ranges overlap), so a keyed scan reads the whole `fen` column: 0.55 GB per file, **≈ 11 GB for all 20**; 51 s for one file. 955 of 1,000 ECO end positions found in that one file | `spike/measure.py` |
| F9 | **S3:** of 10,000 evaluation FENs with an en passant square, **0 differ in en passant** from `epd()`; 68 differ **only in castling rights** (rights listed that the pieces no longer allow; Lichess does not clean them). An exact-string join would miss those positions | `spike/measure.py` + follow-up check |
| F10 | **First workflow run (2026-12-05):** reading `hf://` files with DuckDB makes many small range requests, each counted against Hugging Face's limit of **5,000 `/resolve/` requests per 5 minutes**, even with a token. File 1 of 62 exhausted it (HTTP 429). Fix: download each file whole (one `/resolve/` request, then the CDN), read it locally, delete it | run 47540591963 log |
| F11 | **First bundle (run 47542134408):** 184,345 of 1,271,577 sampled games (14.5%) were skipped. Lichess's analysed games mark moves with glyphs (`Ne5?!`, `Qh5??`), which python-chess rejects, so every analysed game was dropped. Fix: strip `!` and `?` from each move; on 20,000 real games, 0 are skipped. The golden test now requires under 0.1% skipped | 20,000 games of `train-00000` |
| F6 | `core`'s ECO graph has 7,983 positions and 198 merged transpositions (Phase 0 golden values) — a cross-language check for the pipeline's own replay | `packages/core/test/eco-graph.test.ts` |

## Requirements (R)

| ID | Requirement | Status |
|----|-------------|--------|
| R0 | A first small bundle is built by the pipeline from one sampled month, one rating band and one time control, and checked into the repository | Core goal |
| R1 | Every key in the bundle is exactly the key `core`'s `positionKey()` gives for that position | Must-have |
| R2 | For each in-scope position, each move played has its game count and results (white wins, draws, black wins) | Must-have |
| R3 | Each in-scope position carries the engine evaluation from the Lichess evaluations dataset when one exists, and is marked as missing otherwise | Must-have |
| R4 | Only positions on the ECO tree or within a few moves past it are kept (§9 Scope) | Must-have |
| R5 | One compressed SQLite file, at most 5 MB compressed, with a schema version | Must-have |
| R6 | The sample is 1–2 million games after filtering by month, rating band and time control (§9) | Must-have |
| R7 | The bundle holds no usernames, game links or other personal data | Must-have |
| R8 | A rebuild with the same inputs gives the same bundle contents | Must-have |
| R9 | Golden tests cover position keys, transposition merging and the bundle schema (§9 Checks) | Must-have |
| R10 | The pipeline uses the ECO files vendored in `core`, not a second copy | Must-have |
| R11 | A build runs on the founder's Mac without a server, within the free disk | Must-have |
| R12 | Sources are credited in the bundle and docs (CC0, §11) | Must-have |
| R13 | Nothing from Phase 2+ (no app reader, repertoire, `minGames` fallback, "my move" choice) | Must-have |

## Shapes

### G: How games are read

| Part | Mechanism |
|------|-----------|
| G-A | Download whole Parquet files for the month into a gitignored cache, then DuckDB filters locally |
| G-B | DuckDB `httpfs` reads only the needed columns straight from Hugging Face on every build |
| G-C | G-B for the filter step, writing the filtered sample (`WhiteElo, BlackElo, Result, movetext`) to a local Parquet cache; later builds reuse the cache |

| Req | Requirement | Status | G-A | G-B | G-C |
|-----|-------------|--------|-----|-----|-----|
| R8 | A rebuild with the same inputs gives the same bundle contents | Must-have | ✅ | ❌ | ✅ |
| R11 | A build runs on the founder's Mac without a server, within the free disk | Must-have | ❌ | ✅ | ✅ |

**Notes:**
- G-A fails R11: reaching 1–2 M filtered games may take tens of files (tens of GB) when one band and one time control are a small share of a month.
- G-B fails R8: Hugging Face files can be rewritten upstream; without a local copy a rebuild may differ silently.

### E: How evaluations are joined

| Part | Mechanism |
|------|-----------|
| E-A | Download the 44 GB evaluations dataset once |
| E-B | DuckDB scans the remote `fen` column for the in-scope keys on every build |
| E-C | E-B once per scope change, writing an extract (best row per in-scope key) to the local cache; builds read the extract |

| Req | Requirement | Status | E-A | E-B | E-C |
|-----|-------------|--------|-----|-----|-----|
| R3 | Each in-scope position carries the engine evaluation from the Lichess evaluations dataset when one exists, and is marked as missing otherwise | Must-have | ✅ | ✅ | ✅ |
| R8 | A rebuild with the same inputs gives the same bundle contents | Must-have | ✅ | ❌ | ✅ |
| R11 | A build runs on the founder's Mac without a server, within the free disk | Must-have | ❌ | ✅ | ✅ |

**Notes:**
- E-A fails R11: 44 GB is over a third of the free disk, for a few thousand positions.
- E-B fails R8 for the same reason as G-B.
- "Best row" = deepest `depth`, then most `knodes` (one row per position).

## Selected shape: P = G-C + E-C

| Part | Mechanism | Flag |
|------|-----------|:----:|
| **P1** | **Python project** `tools/pipeline/`: Python 3.12, `duckdb`, `chess` (python-chess), `pytest`; pinned dependencies; `pipeline.toml` holds every build parameter | |
| **P2** | **Keys** `keys.py`: `position_key(board) = board.epd()` (python-chess default `en_passant="legal"`); test runs every case in `fixtures/position-keys.json` | |
| **P3** | **ECO tree** `eco.py`: reads `packages/core/data/eco/*.tsv`, replays with python-chess; tests pin 3,865 lines, 7,983 positions, 198 merged (F6) | |
| **P4** | **Sample** `sample.py`: DuckDB over `hf://` paths of the chosen month, files in name order; filter rated standard games by time control (Lichess rule: base + 40 × increment) and rating band; take the first N games in file order; write `cache/games-<month>-<band>-<tc>.parquet` with `WhiteElo, BlackElo, Result, movetext` only | |
| **P5** | **Replay and count** `count.py`: per game, strip comments, replay SAN; a position is in scope while it is on the ECO tree or at most `plies_past_eco` plies past the last ECO position on that game's path. `positions.games` counts games reaching the position; a move is counted only when both ends are in scope and the mover is in the band (Q3). Each game counts once per position and once per move | |
| **P6** | **Evaluations** `evals.py`: DuckDB scan of the remote evaluations, matching on FEN fields 1, 2, 4, re-keying candidates with `epd()`, best row per key, cached as `cache/evals-<scope hash>.parquet` | |
| **P7** | **Bundle** `bundle.py`: SQLite tables `meta`, `positions`, `moves` (schema below); deterministic row order; `VACUUM`; gzip with fixed mtime; drop positions under `min_position_games` until it fits 5 MB; written to `data/bundles/` | |
| **P8** | **Golden schema test**: opens the built bundle and checks tables, columns, schema version, row invariants (counts add up, every `moves.to_key` exists, no text column looks like a username or URL) | |

**P6 resolved (F8, F9):** the scan reads the full `fen` column once per scope change (≈ 11 GB, about 17 min), then builds read the cached extract. The join matches on pieces, side to move and en passant (FEN fields 1, 2, 4) to collect candidates; each candidate is re-keyed with `epd()` and kept only when the re-keyed value is an in-scope key. Castling rights that Lichess left uncleaned therefore still match.

### Bundle schema (version 1)

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
-- schema_version, built_at_commit, month, files, rating_band, time_control,
-- games_sampled, plies_past_eco, min_position_games, eco_commit, evals_snapshot, licence, credit

CREATE TABLE positions (
  key        TEXT PRIMARY KEY,      -- core positionKey()
  games      INTEGER NOT NULL,      -- times reached in the sample
  eval_cp    INTEGER,               -- white's view; NULL if mate or missing
  eval_mate  INTEGER,               -- NULL if not a mate score or missing
  eval_depth INTEGER                -- NULL when no evaluation exists
) WITHOUT ROWID;

CREATE TABLE moves (
  from_key TEXT NOT NULL REFERENCES positions(key),
  uci      TEXT NOT NULL,
  san      TEXT NOT NULL,
  to_key   TEXT NOT NULL REFERENCES positions(key),
  games    INTEGER NOT NULL,
  white    INTEGER NOT NULL,        -- games won by white after this move
  draws    INTEGER NOT NULL,
  black    INTEGER NOT NULL,
  PRIMARY KEY (from_key, uci)
) WITHOUT ROWID;
```

No breadboard: Phase 1 has no screens.

## Choices decided by the founder (2026-12-04)

| # | Choice | Decision |
|---|--------|----------|
| Q1 | Time control for the first bundle | Rapid (estimated 480–1499 s) |
| Q2 | Rating band (200 points) | 800–999 |
| Q3 | Which rating places a move in the band | The rating of the player who made the move. A game enters the sample when at least one player is in the band; only that player's moves are counted |
| Q4 | How far past the ECO tree to keep positions (`plies_past_eco`) | 8 plies |

## Decisions taken from the directives or the data (not asked)

| Decision | Basis |
|----------|-------|
| Month 2025-09 | Latest month published (F1); §9 "one sampled month" |
| Every matching game in 2025-09 (≈ 1.17 M) | Founder's decision after F7: 1.5 M would need more than one month |
| Build runs on GitHub Actions (manual workflow), not on the founder's Mac | Founder's decision after F7/F8: keep ~57 GB of games and ~11 GB of evaluations off the local connection |
| Time-control categories from `TimeControl` with Lichess's rule (estimated seconds = base + 40 × increment; bullet < 180, blitz < 480, rapid < 1500, classical ≥ 1500) | Matches the categories Lichess shows |
| Python 3.12 venv + pip with pinned `requirements.txt`; DuckDB as a Python package (the CLI is optional) | Uses what is installed (F5); no new tool |
| gzip compression (`.sqlite.gz`) | Browsers decompress it natively (`DecompressionStream`) |
| Bundle path `data/bundles/<month>-<band>-<tc>.sqlite.gz` | Shared by pipeline (writer) and app (reader, Phase 2) |
