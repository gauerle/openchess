"""Structural checks shared by the local smoke build and the golden test of the real bundle."""

import gzip
import re
import sqlite3
import tempfile
from pathlib import Path

import chess

META_KEYS = {
    "schema_version", "min_position_games", "month", "rating_band", "time_control", "plies_past_eco",
    "sample_games", "games_sampled", "games_used", "games_skipped", "games_source", "evals_source",
    "eco_commit", "licence", "credit",
}
UCI = re.compile(r"^[a-h][1-8][a-h][1-8][qrbn]?$")
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"


def open_bundle(path: Path) -> sqlite3.Connection:
    raw = Path(tempfile.mkdtemp()) / "bundle.sqlite"
    raw.write_bytes(gzip.decompress(path.read_bytes()))
    return sqlite3.connect(raw)


def check_bundle(path: Path, max_bytes: int) -> dict[str, str]:
    """Asserts the bundle's invariants; returns its meta table."""
    assert path.stat().st_size <= max_bytes
    db = open_bundle(path)
    meta = dict(db.execute("SELECT key, value FROM meta"))
    assert set(meta) == META_KEYS  # nothing else, and in particular nothing per game or per player

    text_columns = {(t, r[1]) for t in ("meta", "positions", "moves") for r in db.execute(f"PRAGMA table_info({t})") if r[2] == "TEXT"}
    assert text_columns == {("meta", "key"), ("meta", "value"), ("positions", "key"),
                            ("moves", "from_key"), ("moves", "uci"), ("moves", "san"), ("moves", "to_key")}

    assert db.execute("SELECT games FROM positions WHERE key = ?", [START]).fetchone() == (int(meta["games_used"]),)
    for (key,) in db.execute("SELECT key FROM positions"):
        assert chess.Board(key).epd() == key, key
    for from_key, uci, san, to_key in db.execute("SELECT from_key, uci, san, to_key FROM moves"):
        assert UCI.match(uci), uci
        board = chess.Board(from_key)
        move = chess.Move.from_uci(uci)
        assert board.is_legal(move) and board.san(move) == san, (from_key, uci, san)
        board.push(move)
        assert board.epd() == to_key, (from_key, uci)
    orphans = db.execute("SELECT count(*) FROM moves WHERE from_key NOT IN (SELECT key FROM positions) "
                         "OR to_key NOT IN (SELECT key FROM positions)").fetchone()[0]
    assert orphans == 0
    return meta


def evaluation_share(path: Path) -> float:
    db = open_bundle(path)
    return db.execute("SELECT avg(eval_depth IS NOT NULL) FROM positions").fetchone()[0]
