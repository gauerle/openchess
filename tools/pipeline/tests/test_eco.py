from pathlib import Path

import chess

from opening_pipeline.eco import build_eco_tree, load_eco_lines
from opening_pipeline.keys import position_key

ECO_DIR = Path(__file__).resolve().parents[3] / "packages/core/data/eco"


def key_after(*sans: str) -> str:
    board = chess.Board()
    for san in sans:
        board.push_san(san)
    return position_key(board)


def test_loads_3865_lines():
    lines = load_eco_lines(ECO_DIR)
    assert len(lines) == 3865
    assert lines[0].eco == "A00" and lines[0].sans == ("Nh3",) and (lines[0].file, lines[0].line) == ("a.tsv", 2)


def test_tree_matches_core():
    # Golden values from packages/core/test/eco-graph.test.ts.
    tree = build_eco_tree(load_eco_lines(ECO_DIR))
    assert len(tree.keys) == 7983
    assert sum(len(parents) >= 2 for parents in tree.parents.values()) == 198


def test_transposition_is_one_key():
    tree = build_eco_tree(load_eco_lines(ECO_DIR))
    assert key_after("e3", "e5", "c4") == key_after("c4", "e5", "e3")
    assert key_after("e3", "e5", "c4") in tree.keys
    assert position_key(chess.Board()) in tree.keys
