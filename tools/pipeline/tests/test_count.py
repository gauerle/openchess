import chess

from opening_pipeline.count import GameRow, count_games, merge_counts
from opening_pipeline.eco import EcoLine, build_eco_tree
from opening_pipeline.keys import position_key

TREE = build_eco_tree([EcoLine("X00", "Line A", ("e4", "e5"), "t.tsv", 2), EcoLine("X00", "Line B", ("d4", "d5"), "t.tsv", 3)])
BAND = (800, 1000)


def key_after(*sans: str) -> str:
    board = chess.Board()
    for san in sans:
        board.push_san(san)
    return position_key(board)


START = key_after()


def test_counts_in_band_moves_with_results():
    games = [GameRow(900, 1200, "1-0", "1. e4 e5 2. Nf3 1-0"), GameRow(900, 1200, "1/2-1/2", "1. e4 e5 2. Nf3 1/2-1/2")]
    counts = count_games(games, TREE, BAND, plies_past_eco=8)
    e4 = counts.moves[(START, "e2e4")]
    assert (e4.san, e4.to_key, e4.games, e4.white, e4.draws, e4.black) == ("e4", key_after("e4"), 2, 1, 1, 0)
    assert (key_after("e4"), "e7e5") not in counts.moves  # black (1200) is out of band
    assert counts.positions[START] == 2
    assert counts.positions[key_after("e4", "e5")] == 2  # reached, whoever moved
    assert (counts.games_used, counts.games_skipped) == (2, 0)


def test_scope_stops_past_eco():
    game = GameRow(900, 900, "1-0", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0")
    counts = count_games([game], TREE, BAND, plies_past_eco=2)
    assert counts.positions[key_after("e4", "e5", "Nf3", "Nc6")] == 1  # 2 plies past the e5 leaf
    assert key_after("e4", "e5", "Nf3", "Nc6", "Bb5") not in counts.positions
    assert (key_after("e4", "e5", "Nf3", "Nc6"), "f1b5") not in counts.moves


def test_repeated_position_counts_once_per_game():
    game = GameRow(900, 1200, "1-0", "1. e4 e5 2. Nf3 Nf6 3. Ng1 Ng8 4. Nf3 1-0")
    counts = count_games([game], TREE, BAND, plies_past_eco=8)
    after_e5 = key_after("e4", "e5")
    assert counts.positions[after_e5] == 1
    assert counts.moves[(after_e5, "g1f3")].games == 1


def test_unparseable_game_is_skipped():
    good = GameRow(900, 900, "0-1", "1. d4 d5 2. c4 0-1")
    bad = GameRow(900, 900, "1-0", "1. e4 e5 2. Ke3 1-0")
    alone = count_games([good], TREE, BAND, plies_past_eco=8)
    mixed = count_games([bad, good], TREE, BAND, plies_past_eco=8)
    assert (mixed.games_used, mixed.games_skipped) == (1, 1)
    assert mixed.positions == alone.positions
    assert mixed.moves == alone.moves


def test_missing_elo_is_not_in_band():
    counts = count_games([GameRow(None, 900, "1-0", "1. e4 e5 1-0")], TREE, BAND, plies_past_eco=8)
    assert (START, "e2e4") not in counts.moves
    assert (key_after("e4"), "e7e5") in counts.moves


def test_merging_chunks_equals_counting_all_at_once():
    games = [
        GameRow(900, 900, "1-0", "1. e4 e5 2. Nf3 1-0"),
        GameRow(900, 1200, "0-1", "1. e4 c5 0-1"),
        GameRow(900, 900, "1-0", "1. e4 e5 2. Ke3 1-0"),
        GameRow(1200, 900, "1/2-1/2", "1. d4 d5 2. c4 1/2-1/2"),
    ]
    whole = count_games(games, TREE, BAND, plies_past_eco=8)
    merged = merge_counts([count_games(games[:2], TREE, BAND, 8), count_games(games[2:], TREE, BAND, 8)])
    assert merged == whole
