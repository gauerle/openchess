import gzip
import sqlite3
from pathlib import Path

import pytest

from opening_pipeline.bundle import write_bundle
from opening_pipeline.count import Counts, MoveCount
from opening_pipeline.evals import Eval


def synthetic_counts(n: int) -> Counts:
    """A chain of n positions k0 -> k1 -> ...; position i is reached by (i % 7) + 1 games."""
    counts = Counts(games_used=10, games_skipped=1)
    for i in range(n):
        counts.positions[f"k{i:05d}"] = (i % 7) + 1
    for i in range(n - 1):
        games = min(counts.positions[f"k{i:05d}"], counts.positions[f"k{i + 1:05d}"])
        counts.moves[(f"k{i:05d}", "e2e4")] = MoveCount(f"k{i:05d}", "e2e4", "e4", f"k{i + 1:05d}", games, games, 0, 0)
    return counts


def open_bundle(path: Path, tmp_path: Path) -> sqlite3.Connection:
    raw = tmp_path / "unzipped.sqlite"
    raw.write_bytes(gzip.decompress(path.read_bytes()))
    return sqlite3.connect(raw)


def test_schema_and_meta(tmp_path):
    out = tmp_path / "b.sqlite.gz"
    write_bundle(synthetic_counts(10), {"k00000": Eval(20, None, 30)}, {"month": "2025-09"}, out, 5_000_000)
    db = open_bundle(out, tmp_path)
    columns = {t: [r[1] for r in db.execute(f"PRAGMA table_info({t})")] for t in ("meta", "positions", "moves")}
    assert columns == {
        "meta": ["key", "value"],
        "positions": ["key", "games", "eval_cp", "eval_mate", "eval_depth"],
        "moves": ["from_key", "uci", "san", "to_key", "games", "white", "draws", "black"],
    }
    meta = dict(db.execute("SELECT key, value FROM meta"))
    assert meta == {"month": "2025-09", "schema_version": "1", "min_position_games": "1"}
    assert db.execute("SELECT eval_cp, eval_mate, eval_depth FROM positions WHERE key = 'k00000'").fetchone() == (20, None, 30)
    assert db.execute("SELECT eval_cp, eval_mate, eval_depth FROM positions WHERE key = 'k00001'").fetchone() == (None, None, None)


def test_every_move_end_is_a_position(tmp_path):
    out = tmp_path / "b.sqlite.gz"
    write_bundle(synthetic_counts(50), {}, {}, out, 5_000_000)
    db = open_bundle(out, tmp_path)
    orphans = db.execute(
        "SELECT count(*) FROM moves WHERE from_key NOT IN (SELECT key FROM positions) OR to_key NOT IN (SELECT key FROM positions)"
    ).fetchone()[0]
    assert orphans == 0


def test_deterministic_bytes(tmp_path):
    a, b = tmp_path / "a.sqlite.gz", tmp_path / "b.sqlite.gz"
    write_bundle(synthetic_counts(500), {}, {"month": "2025-09"}, a, 5_000_000)
    write_bundle(synthetic_counts(500), {}, {"month": "2025-09"}, b, 5_000_000)
    assert a.read_bytes() == b.read_bytes()


def test_raises_threshold_to_fit(tmp_path):
    out = tmp_path / "b.sqlite.gz"
    full = write_bundle(synthetic_counts(20_000), {}, {}, out, 5_000_000)
    assert full.min_position_games == 1
    fitted = write_bundle(synthetic_counts(20_000), {}, {}, out, full.bytes - 1)
    assert fitted.min_position_games > 1
    assert out.stat().st_size == fitted.bytes <= full.bytes - 1


def test_fails_when_nothing_fits(tmp_path):
    with pytest.raises(ValueError, match="does not fit"):
        write_bundle(synthetic_counts(100), {}, {}, tmp_path / "b.sqlite.gz", 10)
