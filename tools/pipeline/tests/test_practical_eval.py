"""Practical-evaluation spike analysis (research/practical_eval.py): parsing, split, fits, positions, end to end."""

import json
import math
import random
from pathlib import Path

import chess
import numpy as np
import pytest

from opening_pipeline.build import build
from opening_pipeline.eco import EcoLine, build_eco_tree
from opening_pipeline.keys import position_key
from opening_pipeline.movetext import sans_from_movetext
from research import practical_eval as pe
from test_build import copy_rows

# ------------------------------------------------------------------------------------------ parsing


def test_parses_cp_in_pawns_and_mates_both_ways():
    movetext = ("1. e4 { [%eval 0.17] [%clk 0:10:00] } 1... e5 { [%eval -0.3] [%clk 0:10:00] } "
                "2. Qh5 { [%eval #3] } 2... Nc6 { [%eval #-2] } 3. Bc4 { [%eval 12.5,24] } 1-0")
    assert pe.moves_with_evals(movetext) == [
        ("e4", (0.17, None)), ("e5", (-0.3, None)), ("Qh5", (None, 3)), ("Nc6", (None, -2)), ("Bc4", (12.5, None))]


def test_game_without_evals_has_none_for_every_move():
    movetext = "1. d4 { [%clk 0:10:00] } 1... d5 { [%clk 0:09:58] } 2. c4 $1 e6?! 0-1"
    assert pe.moves_with_evals(movetext) == [("d4", None), ("d5", None), ("c4", None), ("e6", None)]


def test_moves_match_the_bundle_parser():
    movetexts = [
        "1. e4 { [%eval 0.18] } 1... f5? { [%eval 1.44] } 2. exf5!? Nf6?! 3. g4!! Kf7?? 4. Qh5+! Kg8 5. Qe8#?! 1-0",
        "{ game comment [%eval 9.9] } 1. d4 d5 1/2-1/2",
        "",
        "1. e4 { [%eval 0.2] } { [%eval 5.0] } 1... e5 *",
    ]
    for movetext in movetexts:
        assert [san for san, _ in pe.moves_with_evals(movetext)] == sans_from_movetext(movetext)


def test_a_comment_before_the_first_move_and_a_second_eval_are_ignored():
    assert pe.moves_with_evals("{ [%eval 9.9] } 1. d4 { [%eval 0.2] } { [%eval 5.0] } *") == [("d4", (0.2, None))]


def test_parse_eval_edge_cases():
    assert pe.parse_eval("{ [%clk 0:01:00] }") is None
    assert pe.parse_eval("{ [%eval #0] }") is None
    assert pe.parse_eval("{ [%eval 0] }") == (0.0, None)
    assert pe.parse_eval("{ [%eval -12] }") == (-12.0, None)


@pytest.mark.parametrize(("ev", "cp"), [((0.17, None), 17), ((-0.3, None), -30), ((25.0, None), 1000),
                                        ((-11.0, None), -1000), ((None, 4), 1000), ((None, -1), -1000)])
def test_cp_is_clamped_and_mate_maps_to_the_clamp(ev, cp):
    assert pe.cp_white(ev) == cp


def test_pieces_in_key_excludes_kings():
    assert pe.pieces_in_key(position_key(chess.Board())) == 30
    assert pe.pieces_in_key("4k3/8/8/8/8/8/8/4K3 w - -") == 0


# -------------------------------------------------------------------------------------------- split


def test_split_is_deterministic_and_about_80_20():
    ids = range(0, 200_000)
    first = [pe.is_train(i) for i in ids]
    assert first == [pe.is_train(i) for i in ids]
    assert abs(sum(first) / len(first) - 0.8) < 0.005
    assert [pe.is_train(i) for i in reversed(ids)] == first[::-1]  # depends on the id only


def test_split_values_are_pinned():
    # Pinned so that a change of hash, constant or share shows up in review.
    assert [pe.is_train(i) for i in range(12)] == [False] + [True] * 11
    assert sum(pe.is_train(i) for i in range(1000)) == 808
    assert sum(pe.is_train(10**9 + i) for i in range(1000)) == 809



# --------------------------------------------------------------------------------------------- fits


def synthetic_rows(n: int, seed: int, slope) -> dict[str, np.ndarray]:
    """Rows with y ~ Bernoulli(expit(slope(ply) * cp + 0.1 if white to move else -0.1))."""
    rng = np.random.default_rng(seed)
    cp = rng.integers(-800, 801, n).astype(np.int16)
    stm_white = rng.random(n) < 0.5
    ply = rng.integers(1, 41, n).astype(np.int16)
    pieces = rng.integers(0, 31, n).astype(np.int8)
    logit = slope(ply) * cp + np.where(stm_white, 0.1, -0.1)
    y = (rng.random(n) < 1 / (1 + np.exp(-logit))).astype(np.float32)
    return {"cp": cp, "mate": np.zeros(n, bool), "ply": ply, "stm_white": stm_white, "pieces": pieces, "y": y,
            "band": np.ones(n, bool), "train": rng.random(n) < 0.8}


def test_fit_recovers_a_known_k():
    rows = synthetic_rows(200_000, seed=7, slope=lambda ply: 0.006)
    params = pe.k_per_cp("b", pe.fit_logistic("b", rows, np.arange(len(rows["y"]))))
    assert params["k"] == pytest.approx(0.006, rel=0.03)
    assert params["b_white"] == pytest.approx(0.1, abs=0.03)
    assert params["b_black"] == pytest.approx(-0.1, abs=0.03)


def test_fit_recovers_k_by_ply_bucket():
    ks = np.array([0.002, 0.004, 0.006, 0.008])
    rows = synthetic_rows(300_000, seed=11, slope=lambda ply: ks[pe.bucket_index(ply)])
    params = pe.k_per_cp("c_ply", pe.fit_logistic("c_ply", rows, np.arange(len(rows["y"]))))
    for (lo, hi), k in zip(pe.BUCKETS, ks):
        assert params[f"k_{lo}_{hi}"] == pytest.approx(k, rel=0.06)


def test_fit_with_draws_matches_the_mean_score():
    # Fractional outcomes: with cp = 0 everywhere, the fitted intercepts give the mean score per side.
    n = 10_000
    rows = {"cp": np.zeros(n, np.int16), "ply": np.ones(n, np.int16), "pieces": np.full(n, 30, np.int8),
            "stm_white": np.arange(n) % 2 == 0, "y": np.tile(np.array([1, 0.5, 0.5, 0], np.float32), n // 4)}
    params = pe.fit_logistic("b", rows, np.arange(n))
    p = pe.predict("b", params, rows["cp"], rows["stm_white"], rows["ply"], rows["pieces"])
    for side in (True, False):
        sel = rows["stm_white"] == side
        assert p[sel].mean() == pytest.approx(rows["y"][sel].mean(), abs=1e-6)


def test_fit_on_no_rows_is_none():
    rows = synthetic_rows(10, seed=1, slope=lambda ply: 0.005)
    assert pe.fit_logistic("b", rows, np.zeros(0, np.int64)) is None


def test_lichess_curve_values():
    assert pe.predict("a", None, [0], [True], [1], [30])[0] == pytest.approx(0.5)
    assert pe.predict("a", None, [100], [True], [1], [30])[0] == pytest.approx(1 / (1 + math.exp(-0.368208)))
    assert pe.predict("a", None, [5000], [True], [1], [30])[0] == pe.predict("a", None, [1000], [True], [1], [30])[0]


def test_calibration_has_ten_equal_groups():
    p = np.linspace(0, 1, 100)
    groups = pe.calibration(p, (p > 0.5).astype(float))
    assert [g["rows"] for g in groups] == [10] * 10
    assert groups[0]["actual"] == 0 and groups[-1]["actual"] == 1


# --------------------------------------------------------------------------------- positions (PE-Q3)


def synthetic_positions(n: int, m: float, seed: int):
    rng = np.random.default_rng(seed)
    prior = rng.uniform(0.3, 0.7, n)
    truth = rng.beta(m * prior, m * (1 - prior))
    n_tr = rng.integers(5, 200, n).astype(float)
    n_te = np.maximum(1, n_tr // 4)
    return prior, n_tr, rng.binomial(n_tr.astype(int), truth).astype(float), n_te, rng.binomial(n_te.astype(int), truth).astype(float)


def test_beta_binomial_strength_is_recovered():
    prior, n_tr, sy_tr, n_te, sy_te = synthetic_positions(20_000, m=30.0, seed=3)
    fit = pe.fit_strength(pe.blend_beta, prior, n_tr, sy_tr, n_te, sy_te)
    assert 20 < fit["best"] < 45
    curve = {c["strength"]: c["log_loss"] for c in fit["curve"]}
    assert fit["log_loss"] <= min(curve.values()) + 1e-12


def test_strength_goes_to_infinity_when_the_prior_is_exact():
    rng = np.random.default_rng(5)
    prior = rng.uniform(0.3, 0.7, 5000)
    n_tr = rng.integers(5, 50, 5000).astype(float)
    n_te = n_tr.copy()
    fit = pe.fit_strength(pe.blend_beta, prior, n_tr, rng.binomial(n_tr.astype(int), prior).astype(float),
                          n_te, rng.binomial(n_te.astype(int), prior).astype(float))
    assert fit["best"] == math.inf or fit["best"] > 1000


def test_blends():
    prior = np.array([0.5, 0.5, 0.6])
    n_tr = np.array([0.0, 10.0, 30.0])
    sy_tr = np.array([0.0, 8.0, 15.0])
    assert pe.blend_beta(prior, n_tr, sy_tr, 10.0) == pytest.approx([0.5, (8 + 5) / 20, (15 + 6) / 40])
    assert pe.blend_beta(prior, n_tr, sy_tr, 0.0) == pytest.approx([0.5, 0.8, 0.5])
    assert pe.blend_beta(prior, n_tr, sy_tr, math.inf) == pytest.approx(prior)
    assert pe.blend_ramp(prior, n_tr, sy_tr, 20.0) == pytest.approx([0.5, 0.5 * 0.8 + 0.5 * 0.5, 0.5])


def test_position_metrics_equal_per_game_sums():
    # Totals per position give the same log-loss and Brier as listing every test game.
    games = {0: [1, 1, 0.5, 0], 1: [0, 0.5], 2: [1]}
    p = np.array([0.6, 0.3, 0.9])
    n = np.array([len(g) for g in games.values()], float)
    sy = np.array([sum(g) for g in games.values()])
    sy2 = np.array([sum(v * v for v in g) for g in games.values()])
    flat_p = np.concatenate([[p[i]] * len(g) for i, g in games.items()])
    flat_y = np.concatenate(list(games.values()))
    got = pe.position_metrics(p, n, sy, sy2)
    assert got["log_loss"] == pytest.approx(-np.mean(flat_y * np.log(flat_p) + (1 - flat_y) * np.log(1 - flat_p)))
    assert got["brier"] == pytest.approx(np.mean((flat_y - flat_p) ** 2))


def test_weighted_quantile():
    values = np.array([0.2, 0.9, 0.5])
    assert pe.weighted_quantile(values, np.array([1.0, 1.0, 8.0]), 0.10) == 0.2
    assert pe.weighted_quantile(values, np.array([1.0, 1.0, 8.0]), 0.50) == 0.5
    assert pe.weighted_quantile(np.zeros(0), np.zeros(0), 0.1) is None


# ---------------------------------------------------------------------------- one chunk, by hand


def key_after(*sans: str) -> str:
    board = chess.Board()
    for san in sans:
        board.push_san(san)
    return position_key(board)


def test_process_chunk_rows_for_the_side_to_move():
    tree = build_eco_tree([EcoLine("X00", "A", ("e4", "e5"), "t.tsv", 2)])
    pe._init_worker(pe.Context(tree, (800, 1000), 8, frozenset({key_after(), key_after("e4"), key_after("e4", "e5")})))
    rows = [
        (0, 900, 1500, "0-1", "1. e4 { [%eval 0.3] } 1... e5 { [%eval #-3] } 2. Nf3 { [%eval -1.2] } 2... d6 0-1"),
        (1, 900, 900, "1-0", "1. e4 e5 2. Nf3 1-0"),                     # not analysed
        (2, 900, 900, "*", "1. e4 { [%eval 0.3] } 1... e5 *"),            # analysed, no result
    ]
    part = pe.process_chunk(rows)
    q2 = part.q2
    assert q2["ply"].tolist() == [1, 2, 3]
    assert q2["stm_white"].tolist() == [False, True, False]
    assert q2["cp"].tolist() == [-30, -1000, 120]          # side to move's view
    assert q2["mate"].tolist() == [False, True, False]
    assert q2["y"].tolist() == [1.0, 0.0, 1.0]             # 0-1, from the side to move
    assert q2["band"].tolist() == [False, True, False]     # black (1500) is out of band
    assert q2["pieces"].tolist() == [30, 30, 30]
    assert q2["train"].tolist() == [pe.is_train(0)] * 3
    assert part.q1["games"].tolist() == [3, 2]
    assert part.q1["valid_result"].tolist() == [2, 1]
    assert part.q1["evaluated"][1][1:4].tolist() == [2, 1, 1]
    assert part.q1["band_sides"][0].tolist() == [1, 0, 2, 0]
    assert sum(part.games) == 3


def test_games_glob_is_local_only(tmp_path):
    with pytest.raises(ValueError):
        pe.game_files("hf://datasets/Lichess/standard-chess-games/data/*.parquet")
    with pytest.raises(FileNotFoundError):
        pe.game_files(str(tmp_path / "*.parquet"))


# ------------------------------------------------------------------------ positions, by hand (PE-Q4/5)


def test_position_predictors_and_v1_stop_by_hand():
    start, x = key_after(), key_after("e4")
    y1, y2, y3 = key_after("e4", "e5"), key_after("e4", "c5"), key_after("e4", "a6")
    # X: white just moved; the bundle evaluates X at +60 cp, replies e5 -> +40, c5 -> +300, a6 -> none.
    bundle = pe.Bundle(meta={"rating_band": "800-1000"},
                       evals={x: (60, None), y1: (40, None), y2: (300, None)},
                       keys=frozenset({start, x, y1, y2, y3}),
                       ply={start: 0, x: 1, y1: 2, y2: 2, y3: 2}, moves={})
    collected = pe.Collected(pe.new_q1((800, 1000)))
    collected.train_moves = {(start, "e2e4"): [x, 100, 60, 20, 20],        # white's train score 0.7
                             (x, "e7e5"): [y1, 60, 0, 0, 0], (x, "c7c5"): [y2, 30, 0, 0, 0], (x, "a7a6"): [y3, 10, 0, 0, 0]}
    collected.test_moves = {(start, "e2e4"): [x, 20, 10, 4, 6]}             # white's test score 0.6
    curves = {"best": "b", "models": {"b": {"raw": [0.368208, 0.0, 0.0]}}}  # the Lichess slope, no intercepts
    got = pe.analyse_positions(bundle, collected, curves, min_games=50, covered_share=0.05)
    assert got["positions"]["evaluated"] == 1
    lich = lambda cp: 1 / (1 + math.exp(-pe.LICHESS_K * cp))
    p = {r["predictor"]: r for r in got["metrics"]}
    replies = (60 * lich(40) + 30 * lich(300)) / 90                   # a6 has no eval: left out
    expected = {"i": lich(60), "ii": lich(60), "iii": replies, "iv": 0.7}
    for name, value in expected.items():
        sy, n = 10 + 4 / 2, 20
        assert p[name]["log_loss"] == pytest.approx(-(sy * math.log(value) + (n - sy) * math.log(1 - value)) / n)
    # a6 is covered (10% of 100 reply games) and has no evaluation, so no rule stops at any floor.
    assert all(s["positions"] == 0 for s in got["stops"])
    assert got["positions"]["covered_reply_without_eval"] == 1


def test_position_stops_when_covered_replies_are_evaluated():
    start, x = key_after(), key_after("e4")
    y1, y2 = key_after("e4", "e5"), key_after("e4", "c5")
    bundle = pe.Bundle(meta={"rating_band": "800-1000"}, evals={x: (60, None), y1: (200, None), y2: (300, None)},
                       keys=frozenset({start, x, y1, y2}), ply={start: 0, x: 1, y1: 2, y2: 2}, moves={})
    collected = pe.Collected(pe.new_q1((800, 1000)))
    collected.train_moves = {(start, "e2e4"): [x, 100, 70, 0, 30],
                             (x, "e7e5"): [y1, 60, 0, 0, 0], (x, "c7c5"): [y2, 40, 0, 0, 0]}
    collected.test_moves = {(start, "e2e4"): [x, 20, 15, 0, 5]}
    curves = {"best": "b", "models": {"b": {"raw": [0.368208, 0.0, 0.0]}}}
    got = pe.analyse_positions(bundle, collected, curves, min_games=50, covered_share=0.05)
    stops = {(s["rule"], s["target"], s["floor"]): s for s in got["stops"]}
    # V1: replies (60 x 67.5% + 40 x 75.2%) / 100 = 70.6%; observed 70%; both replies >= 55%.
    assert stops[("V1", 0.70, 0.55)]["positions"] == 1
    assert stops[("V1", 0.70, 0.55)]["actual_mean"] == pytest.approx(0.75)
    assert stops[("V1", 0.70, 0.55)]["positions_p10"] == 1 and stops[("V1", 0.70, 0.55)]["actual_p10"] == pytest.approx(0.75)
    assert stops[("V1", 0.75, 0.40)]["positions"] == 0
    assert stops[("i", 0.55, 0.40)]["positions"] == 1      # own eval 60 cp -> 55.5%
    assert stops[("i", 0.60, 0.40)]["positions"] == 0


# ------------------------------------------------------------------------------------- end to end

GAME_COLUMNS = "WhiteElo, BlackElo, Result, movetext, TimeControl, White, Black, Site"


def fixture_games(n: int, seed: int) -> tuple[list[tuple], dict[str, int]]:
    """Seeded random legal games; a third carry [%eval] comments. Returns the rows and an eval per early position."""
    rng = random.Random(seed)
    rows, evals = [], {}
    for g in range(n):
        board = chess.Board()
        analysed = g % 3 == 0
        parts = []
        cp = 0
        for ply in range(1, rng.randint(6, 50)):
            moves = sorted(board.legal_moves, key=lambda m: m.uci())
            if not moves:
                break
            # Early plies pick among a few moves so positions repeat across games.
            move = moves[rng.randrange(min(3, len(moves)))] if ply <= 6 else rng.choice(moves)
            san = board.san(move)
            board.push(move)
            if ply <= 12:
                evals.setdefault(board.fen(), rng.randint(-400, 400))
            number = f"{(ply + 1) // 2}. " if ply % 2 else f"{ply // 2}... "
            cp += rng.randint(-60, 60)
            comment = f" {{ [%eval {cp / 100:.2f}] [%clk 0:10:00] }}" if analysed else " { [%clk 0:10:00] }"
            parts.append(f"{number}{san}{comment}")
        result = rng.choice(["1-0", "0-1", "1/2-1/2"]) if cp == 0 else ("1-0" if rng.random() < 1 / (1 + math.exp(-cp / 150)) else "0-1")
        welo, belo = rng.choice([850, 950, 1300]), rng.choice([850, 950, 1300])
        rows.append((welo, belo, result, " ".join(parts) + f" {result}", "600+0", f"zqxuser{g}w", f"zqxuser{g}b", f"https://lichess.org/{g}"))
    return rows, evals


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("pe")
    games_dir, evals_dir = tmp / "games", tmp / "evals"
    games_dir.mkdir(), evals_dir.mkdir()
    rows, evals = fixture_games(240, seed=2026)
    copy_rows(games_dir / "train-00000.parquet", GAME_COLUMNS, rows)
    copy_rows(evals_dir / "data_0000.parquet", "fen, line, depth, knodes, cp, mate",
              [(fen, "a1a2", 30, 100, cp, None) for fen, cp in sorted(evals.items())])
    config = tmp / "pipeline.toml"
    config.write_text('month = "2025-09"\nrating_band = [800, 1000]\ntime_control = "rapid"\n'
                      "sample_games = 0\nplies_past_eco = 8\nmax_bundle_bytes = 5000000\n")
    bundle = tmp / "bundle.sqlite.gz"
    build(config, tmp / "cache", bundle, games=str(games_dir / "*.parquet"), evals=str(evals_dir / "*.parquet"))
    sample = str(tmp / "cache" / "games-*.parquet")
    results = pe.run(sample, bundle, tmp / "out", workers=1, chunk=50)
    return tmp, sample, bundle, rows, results


def test_end_to_end_report_and_results(built):
    tmp, _, _, rows, results = built
    report = (tmp / "out" / "report.md").read_text()
    for q in range(1, 8):
        assert f"- PE-Q{q}:" in report
    assert json.loads((tmp / "out" / "results.json").read_text()) == results
    eligible = [r for r in rows if 800 <= r[0] < 1000 or 800 <= r[1] < 1000]
    assert results["run"]["games_read"] == len(eligible)
    assert results["run"]["sample_matches_bundle"] is True
    assert results["q1"]["analysed"] == sum("[%eval" in r[3] for r in eligible)
    assert results["run"]["train_games"] == sum(pe.is_train(i) for i in range(len(eligible)))
    assert results["q2"]["best"] in ("b", "c_ply", "c_mat")
    assert results["positions"]["positions"]["evaluated"] > 0
    assert len(results["positions"]["stops"]) == 7 * len(pe.TARGETS) * len(pe.FLOORS)
    for text in ("lichess.org/", "zqxuser"):  # no game links or usernames in the outputs
        assert text not in report and text not in json.dumps(results)


def test_train_plus_test_counts_rebuild_the_bundle(built):
    _, sample, bundle_path, _, _ = built
    bundle = pe.load_bundle(bundle_path)
    ctx = pe.Context(pe.build_eco_tree(pe.load_eco_lines(pe.ECO_DIR)), bundle.band, int(bundle.meta["plies_past_eco"]), bundle.keys)
    collected = pe.collect(pe.read_chunks(pe.game_files(sample), 50), ctx, workers=1)
    total = {}
    for source in (collected.train_moves, collected.test_moves):
        for mid, (to_key, *counts) in source.items():
            entry = total.setdefault(mid, [to_key, 0, 0, 0, 0])
            for i, v in enumerate(counts, start=1):
                entry[i] += v
    assert {mid: tuple(v) for mid, v in total.items()} == bundle.moves


def test_parallel_run_gives_the_same_results(built):
    tmp, sample, bundle, _, results = built
    again = pe.run(sample, bundle, tmp / "out2", workers=2, chunk=37)
    strip = lambda r: {k: v for k, v in r.items() if k != "seconds"} | {"run": {k: v for k, v in r["run"].items() if k != "workers"}}
    assert strip(again) == strip(results)
