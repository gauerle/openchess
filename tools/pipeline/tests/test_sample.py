from pathlib import Path

import duckdb
import pytest

from opening_pipeline.config import BuildConfig, load_config
from opening_pipeline.sample import list_files, month_glob, sample_games

COLUMNS = "WhiteElo, BlackElo, Result, movetext, TimeControl, White, Black, Site"


def write_games(path: Path, rows: list[tuple]) -> str:
    values = ", ".join("(" + ", ".join("NULL" if v is None else repr(v) for v in row) + ")" for row in rows)
    duckdb.execute(f"COPY (SELECT * FROM (VALUES {values}) t({COLUMNS})) TO '{path}' (FORMAT parquet)")
    return str(path)


def config(sample_games: int) -> BuildConfig:
    return BuildConfig(month="2025-09", rating_band=(800, 1000), time_control="rapid",
                       sample_games=sample_games, plies_past_eco=8, max_bundle_bytes=5_000_000)


def read(path: Path) -> list[tuple]:
    return duckdb.execute(f"SELECT * FROM '{path}'").fetchall()


def rapid(white, black, moves):
    return (white, black, "1-0", moves, "600+0", "alice", "bob", "https://lichess.org/x")


def test_filters_band_and_time_control(tmp_path):
    source = write_games(tmp_path / "a.parquet", [
        rapid(850, 1500, "1. e4"),                                                    # kept
        rapid(1500, 1600, "1. d4"),                                                   # nobody in band
        (850, 900, "1-0", "1. c4", "180+2", "alice", "bob", "https://lichess.org/y"),  # blitz
        rapid(None, 1500, "1. Nf3"),                                                  # missing Elo
        (900, 900, "1-0", "1. b3", "-", "alice", "bob", "https://lichess.org/z"),     # correspondence
    ])
    out = tmp_path / "sample.parquet"
    assert sample_games([source], config(0), out) == 1
    assert read(out) == [(850, 1500, "1-0", "1. e4")]


def test_takes_first_n_in_file_order(tmp_path):
    first = write_games(tmp_path / "1.parquet", [rapid(900, 900, "1. a3"), rapid(900, 900, "1. b3")])
    second = write_games(tmp_path / "2.parquet", [rapid(900, 900, "1. c3"), rapid(900, 900, "1. d3")])
    out = tmp_path / "sample.parquet"
    assert sample_games([first, second], config(3), out) == 3
    assert [row[3] for row in read(out)] == ["1. a3", "1. b3", "1. c3"]


def test_zero_means_every_matching_game(tmp_path):
    first = write_games(tmp_path / "1.parquet", [rapid(900, 900, "1. a3"), rapid(900, 900, "1. b3")])
    second = write_games(tmp_path / "2.parquet", [rapid(900, 900, "1. c3"), rapid(900, 900, "1. d3")])
    assert sample_games([first, second], config(0), tmp_path / "sample.parquet") == 4


def test_output_has_no_personal_columns(tmp_path):
    source = write_games(tmp_path / "a.parquet", [rapid(900, 900, "1. e4")])
    out = tmp_path / "sample.parquet"
    sample_games([source], config(0), out)
    columns = [c[0] for c in duckdb.execute(f"DESCRIBE SELECT * FROM '{out}'").fetchall()]
    assert columns == ["WhiteElo", "BlackElo", "Result", "movetext"]


def test_month_glob_and_listing(tmp_path):
    assert month_glob("2025-09") == "hf://datasets/Lichess/standard-chess-games/data/year=2025/month=09/*.parquet"
    for name in ["train-00001.parquet", "train-00000.parquet"]:
        write_games(tmp_path / name, [rapid(900, 900, "1. e4")])
    assert [Path(f).name for f in list_files(str(tmp_path / "*.parquet"))] == ["train-00000.parquet", "train-00001.parquet"]


def test_load_config(tmp_path):
    path = tmp_path / "pipeline.toml"
    path.write_text('month = "2025-09"\nrating_band = [800, 1000]\ntime_control = "rapid"\n'
                    "sample_games = 0\nplies_past_eco = 8\nmax_bundle_bytes = 5000000\n")
    assert load_config(path) == config(0)


def test_load_config_rejects_unknown_time_control(tmp_path):
    path = tmp_path / "pipeline.toml"
    path.write_text('month = "2025-09"\nrating_band = [800, 1000]\ntime_control = "quick"\n'
                    "sample_games = 0\nplies_past_eco = 8\nmax_bundle_bytes = 5000000\n")
    with pytest.raises(ValueError, match="time_control"):
        load_config(path)
