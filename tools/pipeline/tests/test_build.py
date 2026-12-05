"""Local smoke build from fixture files: no network, same code path as the real build."""

from pathlib import Path

import duckdb

from bundle_checks import check_bundle, evaluation_share
from opening_pipeline.build import build

GAME_COLUMNS = "WhiteElo, BlackElo, Result, movetext, TimeControl, White, Black, Site"
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"


def copy_rows(path: Path, columns: str, rows: list[tuple]) -> None:
    values = ", ".join("(" + ", ".join("NULL" if v is None else repr(v) for v in row) + ")" for row in rows)
    duckdb.execute(f"COPY (SELECT * FROM (VALUES {values}) t({columns})) TO '{path}' (FORMAT parquet)")


def test_smoke_build_from_fixture_files(tmp_path):
    games_dir, evals_dir = tmp_path / "games", tmp_path / "evals"
    games_dir.mkdir(), evals_dir.mkdir()
    rows = [
        (900, 1300, "1-0", "1. e4 { [%clk 0:10:00] } 1... e5 2. Nf3 Nc6 3. Bb5 1-0", "600+0", "a", "b", "https://lichess.org/1"),
        (1300, 900, "0-1", "1. d4 d5 2. c4 e6 0-1", "900+10", "c", "d", "https://lichess.org/2"),
        (900, 900, "1/2-1/2", "1. e4 c5 2. Nf3 d6 1/2-1/2", "600+5", "e", "f", "https://lichess.org/3"),
        (900, 900, "1-0", "1. e4 e5 2. Ke3 1-0", "600+0", "g", "h", "https://lichess.org/4"),       # skipped
        (900, 900, "1-0", "1. b4 1-0", "180+0", "i", "j", "https://lichess.org/5"),                # blitz
    ]
    copy_rows(games_dir / "train-00000.parquet", GAME_COLUMNS, rows)
    copy_rows(evals_dir / "data_0000.parquet", "fen, line, depth, knodes, cp, mate", [(START, "e2e4", 40, 1000, 18, None)])
    config = tmp_path / "pipeline.toml"
    config.write_text('month = "2025-09"\nrating_band = [800, 1000]\ntime_control = "rapid"\n'
                      "sample_games = 0\nplies_past_eco = 8\nmax_bundle_bytes = 5000000\n")
    out = tmp_path / "bundle.sqlite.gz"

    summary = build(config, tmp_path / "cache", out, games=str(games_dir / "*.parquet"), evals=str(evals_dir / "*.parquet"))

    meta = check_bundle(out, 5_000_000)
    assert (meta["games_sampled"], meta["games_used"], meta["games_skipped"]) == ("4", "3", "1")
    assert summary["positions"] > 0 and evaluation_share(out) > 0

    again = tmp_path / "again.sqlite.gz"
    build(config, tmp_path / "cache", again, games=str(games_dir / "*.parquet"), evals=str(evals_dir / "*.parquet"))
    assert again.read_bytes() == out.read_bytes()
