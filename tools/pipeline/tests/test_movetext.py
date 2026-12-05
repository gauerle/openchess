import pytest

from opening_pipeline.movetext import sans_from_movetext


def test_strips_comments_numbers_nags_and_result():
    movetext = "1. e4 { [%clk 0:10:00] } 1... c5 { [%eval 0.3] [%clk 0:09:58] } 2. Nf3 $1 d6 1-0"
    assert sans_from_movetext(movetext) == ["e4", "c5", "Nf3", "d6"]


@pytest.mark.parametrize("result", ["1-0", "0-1", "1/2-1/2", "*"])
def test_drops_every_result_token(result):
    assert sans_from_movetext(f"1. d4 d5 {result}") == ["d4", "d5"]


def test_empty_movetext():
    assert sans_from_movetext("") == []


def test_strips_annotation_glyphs_from_analysed_games():
    movetext = ("1. e4 { [%eval 0.18] } 1... f5? { [%eval 1.44] } 2. exf5!? Nf6?! 3. g4!! Kf7?? "
                "4. Qh5+! Kg8 5. Qe8#?! 1-0")
    assert sans_from_movetext(movetext) == ["e4", "f5", "exf5", "Nf6", "g4", "Kf7", "Qh5+", "Kg8", "Qe8#"]
