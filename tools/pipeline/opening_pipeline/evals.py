"""Best engine evaluation per in-scope position, from the Lichess evaluations dataset (shaping doc, P6)."""

import hashlib
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import chess

from opening_pipeline.db import connect
from opening_pipeline.fetch import local_files

EVALS_GLOB = "hf://datasets/Lichess/chess-position-evaluations/data/*.parquet"
# Part of the cache key: bump when the choice of evaluation changes, so old extracts are not reused.
SELECTION = "best-line-for-mover-v2"


@dataclass(frozen=True)
class Eval:
    cp: int | None    # white's view; None when the score is a mate
    mate: int | None  # moves to mate, white's view; None when not a mate score
    depth: int


def _match_fields(fen: str) -> str:
    """Pieces, side to move and en passant: the FEN fields Lichess writes the same way we do (F9)."""
    fields = fen.split(" ")
    return f"{fields[0]} {fields[1]} {fields[3]}"


def _score_for_mover(cp: int | None, mate: int | None, turn: str) -> int:
    """A line's score from the side to move's view, for ranking: mating sooner > any cp > being mated later."""
    sign = 1 if turn == "w" else -1
    if mate is not None:
        m = mate * sign
        return 10**6 - m if m > 0 else -(10**6) - m
    return (cp or 0) * sign


def best_evals(keys: Iterable[str], sources: Sequence[str], cache: Path) -> dict[str, Eval]:
    """One evaluation per key: deepest, then most nodes, then the line best for the side to move,
    then smallest line. Cached by keys and sources."""
    wanted = sorted(set(keys))
    digest = hashlib.sha256("\n".join(wanted + ["--", SELECTION] + list(sources)).encode()).hexdigest()[:16]
    cached = cache / f"evals-{digest}.parquet"
    con = connect()
    if not cached.exists():
        cache.mkdir(parents=True, exist_ok=True)
        con.execute("CREATE TABLE wanted AS SELECT DISTINCT unnest(?::TEXT[]) AS fields", [[_match_fields(k) for k in wanted]])
        candidates = []
        for source in local_files(sources):  # hf:// files are downloaded whole, one at a time
            candidates += con.execute(
                """SELECT fen, line, CAST(depth AS INTEGER), knodes, cp, mate
                   FROM read_parquet(?)
                   WHERE split_part(fen, ' ', 1) || ' ' || split_part(fen, ' ', 2) || ' ' || split_part(fen, ' ', 4)
                         IN (SELECT fields FROM wanted)""",
                [str(source)],
            ).fetchall()
        wanted_set = set(wanted)
        best: dict[str, tuple] = {}
        for fen, line, depth, knodes, cp, mate in candidates:
            key = chess.Board(fen).epd()  # cleans castling rights Lichess left in place
            if key not in wanted_set:
                continue
            # One analysis is stored as one row per line (multi-PV): keep the line best for the side to move.
            rank = (-depth, -(knodes or 0), -_score_for_mover(cp, mate, fen.split(" ")[1]), line or "")
            if key not in best or rank < best[key][0]:
                best[key] = (rank, cp, mate, depth)
        rows = sorted((k, cp, mate, depth) for k, (_, cp, mate, depth) in best.items())
        con.execute(
            "CREATE TABLE result AS SELECT unnest(?::TEXT[]) AS key, unnest(?::INTEGER[]) AS cp, "
            "unnest(?::INTEGER[]) AS mate, unnest(?::INTEGER[]) AS depth",
            [[r[0] for r in rows], [r[1] for r in rows], [r[2] for r in rows], [r[3] for r in rows]],
        )
        con.execute(f"COPY (SELECT * FROM result ORDER BY key) TO '{cached}' (FORMAT parquet)")
    rows = con.execute(f"SELECT key, cp, mate, depth FROM '{cached}'").fetchall()
    return {key: Eval(cp, mate, depth) for key, cp, mate, depth in rows}
