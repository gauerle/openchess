"""Phase 1 data spikes (plan Task 1). Reads only metadata and a few columns over HTTP.

S1: share of rapid games with a player rated 800-999 in one games file -> files and GB needed.
S2: whether the evaluations files are sorted by fen, and the cost of a keyed scan of one file.
S3: evaluation FENs with an en passant square round-trip through python-chess epd().
"""

import time
from pathlib import Path

import chess
import duckdb

GAMES = "hf://datasets/Lichess/standard-chess-games/data/year=2025/month=09/train-00000-of-00062.parquet"
GAMES_FILES = 62
EVALS_FILE = "hf://datasets/Lichess/chess-position-evaluations/data/data_0000.parquet"
EVALS_FILES = 20
SAMPLE = 1_500_000
ECO_DIR = Path(__file__).resolve().parents[3] / "packages/core/data/eco"

con = duckdb.connect()


def col_bytes(path: str, columns: list[str]) -> int:
    return con.execute(
        f"SELECT sum(total_compressed_size) FROM parquet_metadata('{path}') WHERE path_in_schema IN ?",
        [columns],
    ).fetchone()[0]


def s1() -> None:
    t = time.time()
    total, rapid, in_band = con.execute(
        f"""
        WITH g AS (
          SELECT WhiteElo w, BlackElo b,
                 TRY_CAST(split_part(TimeControl, '+', 1) AS INT)
                 + 40 * TRY_CAST(split_part(TimeControl, '+', 2) AS INT) AS est
          FROM '{GAMES}')
        SELECT count(*),
               count(*) FILTER (est >= 480 AND est < 1500),
               count(*) FILTER (est >= 480 AND est < 1500
                                AND ((w >= 800 AND w < 1000) OR (b >= 800 AND b < 1000)))
        FROM g"""
    ).fetchone()
    needed_cols = ["WhiteElo", "BlackElo", "Result", "movetext", "TimeControl"]
    per_file = col_bytes(GAMES, needed_cols)
    files = -(-SAMPLE // in_band) if in_band else float("inf")
    print(f"S1 games file: {total:,} games, {rapid:,} rapid, {in_band:,} rapid with a player 800-999 ({time.time() - t:.0f}s)")
    print(f"S1 bytes per file for needed columns: {per_file / 1e9:.2f} GB")
    print(f"S1 estimate: {files} of {GAMES_FILES} files, about {files * per_file / 1e9:.1f} GB to reach {SAMPLE:,} games")


def eco_keys(limit: int) -> list[str]:
    keys = []
    for tsv in sorted(ECO_DIR.glob("*.tsv")):
        for row in tsv.read_text().splitlines()[1:]:
            board = chess.Board()
            for tok in row.split("\t")[2].split():
                if not tok[0].isdigit():
                    board.push_san(tok)
            keys.append(board.epd())
            if len(keys) == limit:
                return keys
    return keys


def s2() -> None:
    groups = con.execute(
        f"""SELECT row_group_id, stats_min_value, stats_max_value
            FROM parquet_metadata('{EVALS_FILE}') WHERE path_in_schema = 'fen' ORDER BY row_group_id"""
    ).fetchall()
    ordered = all(groups[i][2] <= groups[i + 1][1] for i in range(len(groups) - 1))
    print(f"S2 evals file: {len(groups)} row groups; row groups ordered by fen: {ordered}")
    print(f"S2 first/last group ranges: {groups[0][1][:25]}..{groups[0][2][:25]} | {groups[-1][1][:25]}..{groups[-1][2][:25]}")
    fen_bytes = col_bytes(EVALS_FILE, ["fen"])
    print(f"S2 fen column per file: {fen_bytes / 1e9:.2f} GB; all {EVALS_FILES} files about {EVALS_FILES * fen_bytes / 1e9:.1f} GB")
    keys = eco_keys(1000)
    t = time.time()
    found = con.execute(f"SELECT count(DISTINCT fen) FROM '{EVALS_FILE}' WHERE fen IN (SELECT unnest(?))", [keys]).fetchone()[0]
    print(f"S2 keyed scan of one file for 1,000 ECO keys: {found} found in {time.time() - t:.0f}s")


def s3() -> None:
    fens = [r[0] for r in con.execute(
        f"SELECT DISTINCT fen FROM '{EVALS_FILE}' WHERE fen NOT LIKE '% -' LIMIT 10000"
    ).fetchall()]
    changed = [f for f in fens if chess.Board(f).epd() != f]
    print(f"S3 {len(fens):,} evaluation FENs with an en passant square; changed by epd(): {len(changed)}")
    for f in changed[:5]:
        print("   ", f, "->", chess.Board(f).epd())


if __name__ == "__main__":
    for step in (s1, s2, s3):
        step()
