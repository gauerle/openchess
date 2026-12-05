import json
from pathlib import Path

import chess
import pytest

from opening_pipeline.keys import position_key

FIXTURES = json.loads((Path(__file__).resolve().parents[3] / "fixtures/position-keys.json").read_text())


def test_start_position():
    assert position_key(chess.Board()) == "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"


@pytest.mark.parametrize("case", FIXTURES, ids=[c["case"] for c in FIXTURES])
def test_matches_core_fixtures(case):
    assert position_key(chess.Board(case["fen"])) == case["key"]
