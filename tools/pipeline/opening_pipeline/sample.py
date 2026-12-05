"""Deterministic sample of games from the Lichess games dataset (shaping doc, part P4)."""

from collections.abc import Sequence
from pathlib import Path

from opening_pipeline.config import BuildConfig
from opening_pipeline.db import connect
from opening_pipeline.fetch import local_files
from opening_pipeline.timecontrol import seconds_range

KEPT_COLUMNS = "WhiteElo, BlackElo, Result, movetext"  # no usernames, links or dates


def month_glob(month: str) -> str:
    year, mm = month.split("-")
    return f"hf://datasets/Lichess/standard-chess-games/data/year={year}/month={mm}/*.parquet"


def list_files(pattern: str) -> list[str]:
    return sorted(row[0] for row in connect().execute("SELECT file FROM glob(?)", [pattern]).fetchall())


def sample_games(files: Sequence[str], config: BuildConfig, out: Path) -> int:
    """Games in the time control with at least one player in the band, files in the given order,
    rows in file order, until `config.sample_games` (0 = no limit). Writes Parquet; returns the count."""
    low, high = seconds_range(config.time_control)
    band_low, band_high = config.rating_band
    estimate = ("TRY_CAST(split_part(TimeControl, '+', 1) AS INTEGER)"
                " + 40 * TRY_CAST(split_part(TimeControl, '+', 2) AS INTEGER)")
    con = connect()
    taken = 0
    for index, file in enumerate(local_files(files)):  # hf:// files are downloaded whole, one at a time
        if index == 0:
            con.execute(f"CREATE TABLE sample AS SELECT 0::BIGINT AS seq, {KEPT_COLUMNS} FROM read_parquet(?) LIMIT 0", [str(file)])
        remaining = config.sample_games - taken if config.sample_games else None
        con.execute(
            f"""INSERT INTO sample
                SELECT {index}::BIGINT * 1000000000 + file_row_number, {KEPT_COLUMNS}
                FROM read_parquet(?, file_row_number = true)
                WHERE {estimate} >= ? AND (? IS NULL OR {estimate} < ?)
                  AND ((WhiteElo >= ? AND WhiteElo < ?) OR (BlackElo >= ? AND BlackElo < ?))
                ORDER BY file_row_number
                {'LIMIT ' + str(remaining) if remaining else ''}""",
            [str(file), low, high, high, band_low, band_high, band_low, band_high],
        )
        taken = con.execute("SELECT count(*) FROM sample").fetchone()[0]
        if config.sample_games and taken >= config.sample_games:
            break  # before the next file is downloaded
    con.execute(f"COPY (SELECT {KEPT_COLUMNS} FROM sample ORDER BY seq) TO '{out}' (FORMAT parquet)")
    return taken
