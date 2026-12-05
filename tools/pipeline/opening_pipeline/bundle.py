"""The bundle: one gzip-compressed SQLite file (DIRECTIVES.md §9, shaping doc P7)."""

import gzip
import sqlite3
import tempfile
from dataclasses import dataclass
from pathlib import Path

from opening_pipeline.count import Counts
from opening_pipeline.evals import Eval

SCHEMA_VERSION = 1
THRESHOLDS = (1, 2, 3, 5, 8, 13, 21, 34, 50)

SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE positions (
  key        TEXT PRIMARY KEY,
  games      INTEGER NOT NULL,
  eval_cp    INTEGER,
  eval_mate  INTEGER,
  eval_depth INTEGER
) WITHOUT ROWID;
CREATE TABLE moves (
  from_key TEXT NOT NULL REFERENCES positions(key),
  uci      TEXT NOT NULL,
  san      TEXT NOT NULL,
  to_key   TEXT NOT NULL REFERENCES positions(key),
  games    INTEGER NOT NULL,
  white    INTEGER NOT NULL,
  draws    INTEGER NOT NULL,
  black    INTEGER NOT NULL,
  PRIMARY KEY (from_key, uci)
) WITHOUT ROWID;
"""


@dataclass(frozen=True)
class BundleStats:
    min_position_games: int
    positions: int
    moves: int
    bytes: int


def _sqlite_bytes(counts: Counts, evals: dict[str, Eval], meta: dict[str, str], threshold: int) -> tuple[bytes, int, int]:
    kept = {key: games for key, games in counts.positions.items() if games >= threshold}
    moves = [m for m in counts.moves.values() if m.from_key in kept and m.to_key in kept]
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "bundle.sqlite"
        db = sqlite3.connect(path)
        db.executescript(SCHEMA)
        all_meta = {**meta, "schema_version": str(SCHEMA_VERSION), "min_position_games": str(threshold)}
        db.executemany("INSERT INTO meta VALUES (?, ?)", sorted(all_meta.items()))
        db.executemany(
            "INSERT INTO positions VALUES (?, ?, ?, ?, ?)",
            [(key, games, *((e.cp, e.mate, e.depth) if (e := evals.get(key)) else (None, None, None)))
             for key, games in sorted(kept.items())],
        )
        db.executemany(
            "INSERT INTO moves VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            sorted((m.from_key, m.uci, m.san, m.to_key, m.games, m.white, m.draws, m.black) for m in moves),
        )
        db.commit()
        db.execute("VACUUM")
        db.close()
        return path.read_bytes(), len(kept), len(moves)


def write_bundle(counts: Counts, evals: dict[str, Eval], meta: dict[str, str], out: Path, max_bytes: int) -> BundleStats:
    """Writes the smallest-threshold bundle that fits in `max_bytes`; same inputs give the same bytes."""
    for threshold in THRESHOLDS:
        raw, positions, moves = _sqlite_bytes(counts, evals, meta, threshold)
        compressed = gzip.compress(raw, compresslevel=9, mtime=0)
        if len(compressed) <= max_bytes:
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(compressed)
            return BundleStats(threshold, positions, moves, len(compressed))
    raise ValueError(f"bundle does not fit in {max_bytes} bytes even with min_position_games={THRESHOLDS[-1]}")
