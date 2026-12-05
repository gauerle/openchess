"""Builds the bundle: sample -> ECO tree -> count -> evaluations -> SQLite (shaping doc, part P).

Usage (from tools/pipeline):  python -m opening_pipeline.build --config pipeline.toml
The real build runs on GitHub Actions (.github/workflows/build-bundle.yml); locally, use
--games/--evals with small fixture files.
"""

import argparse
import hashlib
import json
import os
import re
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from opening_pipeline.bundle import write_bundle
from opening_pipeline.config import BuildConfig, load_config
from opening_pipeline.count import Counts, GameRow, count_games, merge_counts
from opening_pipeline.db import connect
from opening_pipeline.eco import EcoTree, build_eco_tree, load_eco_lines
from opening_pipeline.evals import EVALS_GLOB, best_evals
from opening_pipeline.sample import list_files, month_glob, sample_games

REPO = Path(__file__).resolve().parents[3]
ECO_DIR = REPO / "packages/core/data/eco"
CHUNK = 20_000
CREDIT = "Lichess games and evaluations datasets (CC0); ECO names from lichess-org/chess-openings (CC0)"

_tree: EcoTree | None = None
_settings: tuple[tuple[int, int], int] | None = None


def _init_worker(tree: EcoTree, band: tuple[int, int], plies: int) -> None:
    global _tree, _settings
    _tree, _settings = tree, (band, plies)


def _count_chunk(rows: list[tuple]) -> Counts:
    band, plies = _settings
    return count_games((GameRow(*row) for row in rows), _tree, band, plies)


def default_out(config: BuildConfig) -> Path:
    return REPO / f"data/bundles/{config.month}-{config.rating_band[0]}-{config.time_control}.sqlite.gz"


def eco_commit() -> str:
    match = re.search(r"\*\*Commit:\*\* `([0-9a-f]+)`", (ECO_DIR / "SOURCE.md").read_text())
    return match.group(1) if match else "unknown"


def build(config_path: Path, cache: Path, out: Path, games: str | None = None, evals: str | None = None) -> dict:
    config = load_config(config_path)
    timings: dict[str, float] = {}
    clock = time.monotonic()

    def lap(step: str) -> None:
        nonlocal clock
        timings[step] = round(time.monotonic() - clock, 1)
        clock = time.monotonic()
        print(f"[{step}] done in {timings[step]} s", flush=True)

    games_glob = games or month_glob(config.month)
    files = list_files(games_glob)
    digest = hashlib.sha256("\n".join(files).encode()).hexdigest()[:12]
    low, high = config.rating_band
    sample_path = cache / f"games-{config.month}-{low}-{high}-{config.time_control}-{config.sample_games}-{digest}.parquet"
    if not sample_path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        sample_games(files, config, sample_path)
    sampled = connect().execute(f"SELECT count(*) FROM '{sample_path}'").fetchone()[0]
    print(f"sample: {sampled:,} games from {len(files)} files", flush=True)
    lap("sample")

    tree = build_eco_tree(load_eco_lines(ECO_DIR))
    reader = connect().execute(f"SELECT WhiteElo, BlackElo, Result, movetext FROM '{sample_path}'")
    chunks = iter(lambda: reader.fetchmany(CHUNK), [])
    with ProcessPoolExecutor(os.cpu_count(), initializer=_init_worker,
                             initargs=(tree, config.rating_band, config.plies_past_eco)) as pool:
        counts = merge_counts(pool.map(_count_chunk, chunks))
    print(f"count: {counts.games_used:,} games used, {counts.games_skipped:,} skipped, "
          f"{len(counts.positions):,} positions, {len(counts.moves):,} moves", flush=True)
    lap("count")

    evaluations = best_evals(counts.positions.keys(), list_files(evals or EVALS_GLOB), cache)
    print(f"evals: {len(evaluations):,} of {len(counts.positions):,} positions", flush=True)
    lap("evals")

    meta = {
        "month": config.month,
        "rating_band": f"{low}-{high}",
        "time_control": config.time_control,
        "plies_past_eco": str(config.plies_past_eco),
        "sample_games": str(config.sample_games),
        "games_sampled": str(sampled),
        "games_used": str(counts.games_used),
        "games_skipped": str(counts.games_skipped),
        "games_source": "Lichess/standard-chess-games (Hugging Face)",
        "evals_source": "Lichess/chess-position-evaluations (Hugging Face)",
        "eco_commit": eco_commit(),
        "licence": "CC0-1.0",
        "credit": CREDIT,
    }
    stats = write_bundle(counts, evaluations, meta, out, config.max_bundle_bytes)
    lap("bundle")

    summary = {
        "games_sampled": sampled, "games_used": counts.games_used, "games_skipped": counts.games_skipped,
        "positions": stats.positions, "moves": stats.moves, "evaluated": len(evaluations),
        "min_position_games": stats.min_position_games, "bytes": stats.bytes, "seconds": timings,
    }
    print("SUMMARY " + json.dumps(summary), flush=True)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", type=Path, default=Path("pipeline.toml"))
    parser.add_argument("--cache", type=Path, default=Path("cache"))
    parser.add_argument("--out", type=Path, help="default: data/bundles/<month>-<band low>-<time control>.sqlite.gz")
    parser.add_argument("--games", help="glob of games Parquet files (default: the month on Hugging Face)")
    parser.add_argument("--evals", help="glob of evaluation Parquet files (default: Hugging Face)")
    args = parser.parse_args()
    build(args.config, args.cache, args.out or default_out(load_config(args.config)), args.games, args.evals)


if __name__ == "__main__":
    main()
