from pathlib import Path

import duckdb

from opening_pipeline.evals import Eval, best_evals

START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"
MATE_POS = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - -"


def write_evals(path: Path, rows: list[tuple]) -> str:
    values = ", ".join("(" + ", ".join("NULL" if v is None else repr(v) for v in row) + ")" for row in rows)
    duckdb.execute(f"COPY (SELECT * FROM (VALUES {values}) t(fen, line, depth, knodes, cp, mate)) TO '{path}' (FORMAT parquet)")
    return str(path)


def test_picks_deepest_then_most_nodes(tmp_path):
    source = write_evals(tmp_path / "e.parquet", [
        (START, "e2e4", 30, 900, 20, None),
        (START, "d2d4", 40, 100, 18, None),
        (START, "c2c4", 40, 500, 15, None),   # deepest, then most nodes
        (AFTER_E4, "c7c5", 35, 100, 30, None),
    ])
    evals = best_evals([START, AFTER_E4], [source], tmp_path / "cache")
    assert evals == {START: Eval(cp=15, mate=None, depth=40), AFTER_E4: Eval(cp=30, mate=None, depth=35)}


def test_several_lines_of_one_analysis_keep_the_best_for_the_side_to_move(tmp_path):
    # One analysis (same depth and nodes) stored as one row per line; the line text must not decide.
    source = write_evals(tmp_path / "e.parquet", [
        (START, "a2a3", 40, 500, -10, None),
        (START, "e2e4", 40, 500, 25, None),   # best for White to move
        (AFTER_E4, "a7a6", 40, 500, 60, None),
        (AFTER_E4, "c7c5", 40, 500, 30, None),  # best for Black to move: lowest cp
    ])
    evals = best_evals([START, AFTER_E4], [source], tmp_path / "cache")
    assert evals == {START: Eval(cp=25, mate=None, depth=40), AFTER_E4: Eval(cp=30, mate=None, depth=40)}


def test_mate_ranks_by_the_side_to_move(tmp_path):
    source = write_evals(tmp_path / "e.parquet", [
        (MATE_POS, "a2a3", 30, 10, 900, None),
        (MATE_POS, "d1d2", 30, 10, None, 3),
        (MATE_POS, "d1d8", 30, 10, None, 1),   # mating soonest is best for White to move
        (AFTER_E4, "a7a6", 30, 10, None, 4),   # White mates: worst for Black to move
        (AFTER_E4, "c7c5", 30, 10, None, -6),  # Black mates in 6
        (AFTER_E4, "e7e5", 30, 10, -800, None),
    ])
    evals = best_evals([MATE_POS, AFTER_E4], [source], tmp_path / "cache")
    assert evals == {MATE_POS: Eval(cp=None, mate=1, depth=30), AFTER_E4: Eval(cp=None, mate=-6, depth=30)}


def test_mate_score_and_missing_position(tmp_path):
    source = write_evals(tmp_path / "e.parquet", [(MATE_POS, "d1d8", 99, 10, None, 1)])
    evals = best_evals([MATE_POS, START], [source], tmp_path / "cache")
    assert evals == {MATE_POS: Eval(cp=None, mate=1, depth=99)}


def test_matches_uncleaned_castling_rights(tmp_path):
    source = write_evals(tmp_path / "e.parquet", [("r3k2r/8/8/8/8/8/8/R3K3 w KQkq -", "a1a8", 20, 10, 500, None)])
    key = "r3k2r/8/8/8/8/8/8/R3K3 w Qkq -"
    assert best_evals([key], [source], tmp_path / "cache") == {key: Eval(cp=500, mate=None, depth=20)}


def test_second_call_uses_cache(tmp_path):
    path = tmp_path / "e.parquet"
    source = write_evals(path, [(START, "e2e4", 30, 900, 20, None)])
    first = best_evals([START], [source], tmp_path / "cache")
    path.unlink()
    assert best_evals([START], [source], tmp_path / "cache") == first


def test_cache_key_includes_the_selection_rule(tmp_path, monkeypatch):
    source = write_evals(tmp_path / "e.parquet", [(START, "e2e4", 30, 900, 20, None)])
    best_evals([START], [source], tmp_path / "cache")
    monkeypatch.setattr("opening_pipeline.evals.SELECTION", "another-rule")
    best_evals([START], [source], tmp_path / "cache")
    assert len(list((tmp_path / "cache").glob("evals-*.parquet"))) == 2
