"""Practical-evaluation spike analysis: PE-Q1 to PE-Q6 of docs/shaping/spike-practical-evaluation.md.

Reads the pipeline's cached game sample (WhiteElo, BlackElo, Result, movetext with [%eval] comments)
and the committed bundle; writes report.md (tables only) and results.json. The real run is the
"Research: practical evaluation" workflow on GitHub Actions; locally, run it on fixture files only.

Usage (from tools/pipeline):
  python -m research.practical_eval --games 'cache/games-*.parquet' \\
      --bundle ../../data/bundles/2025-09-800-rapid.sqlite.gz --out research-out

Conventions:
- Evaluations: centipawns from White's view, clamped to +-1000; a mate maps to the clamp.
- Ply p: the position after p half-moves; its [%eval] is the comment after move p.
- Split: a game is in train when splitmix64(row id) falls in the first 80% of the range;
  row id = file index * 10^9 + row number in the file.
- PE-Q2 rows: (game, ply) with an evaluation, a decisive or drawn result, and the side to move rated
  in the bundle's band. Score from that side: 1 win, 0.5 draw, 0 loss.
- PE-Q4/Q5 positions: bundle positions at ply 1-30 (shortest path in the bundle's move graph) with an
  evaluation; the scored side is the side that just moved, rated in the band (the bundle counts a move
  by its mover's rating). Train and test counts come from opening_pipeline.count.count_games on each split.
"""

import argparse
import glob
import gzip
import json
import math
import os
import re
import sqlite3
import tempfile
import time
from collections import deque
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from dataclasses import dataclass, field
from pathlib import Path

import chess
import numpy as np

from opening_pipeline.build import ECO_DIR
from opening_pipeline.count import Counts, GameRow, count_games
from opening_pipeline.db import connect
from opening_pipeline.eco import EcoTree, build_eco_tree, load_eco_lines
from opening_pipeline.keys import position_key
from opening_pipeline.movetext import GLYPHS, SKIP

LICHESS_K = 0.00368208          # per centipawn: score = 1 / (1 + exp(-k * cp))
CLAMP_CP = 1000
MAX_PLY = 40
BUCKETS = ((1, 10), (11, 20), (21, 30), (31, 40))
OPENING_PLY = 30
MIN_GAMES = 50                   # minGames (docs/superpowers/plans/2026-12-05-phase-2-drill.md)
COVERED_SHARE = 0.05             # a reply is covered when it holds >= 5% of the position's reply games
TRAIN_SHARE = 0.8
EPS = 1e-3                       # predictions are clipped to [EPS, 1 - EPS] for log-loss
TARGETS = (0.55, 0.60, 0.65, 0.70, 0.75)
FLOORS = (0.40, 0.45, 0.50, 0.55)
P10_MIN_GAMES = 20               # the 10th percentile uses stopped positions with >= 20 test games
CHUNK = 20_000
BLOCK = 1_000_000                # rows per block when fitting
ELO_STEP = 50
OPP_EDGES = tuple(range(600, 1600, 100))
MAX_PLIES_HIST = 400
STRENGTH_GRID = (0, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, math.inf)
MASK64 = (1 << 64) - 1
WHITE_SCORE = {"1-0": 1.0, "1/2-1/2": 0.5, "0-1": 0.0}

# ---------------------------------------------------------------------------------------- parsing

TOKEN = re.compile(r"\{[^}]*\}|[^\s{}]+")
EVAL = re.compile(r"\[%eval\s+(#)?([+-]?\d+(?:\.\d+)?)(?:,\d+)?\s*\]")

Eval = tuple[float | None, int | None]  # (pawns, mate), White's view; exactly one is set


def parse_eval(comment: str) -> Eval | None:
    """The [%eval] of one comment: (pawns, None) or (None, mate in n, negative when Black mates)."""
    match = EVAL.search(comment)
    if match is None:
        return None
    if match.group(1):
        mate = int(float(match.group(2)))
        return (None, mate) if mate != 0 else None
    return (float(match.group(2)), None)


def moves_with_evals(movetext: str) -> list[tuple[str, Eval | None]]:
    """SAN moves (as opening_pipeline.movetext.sans_from_movetext) with the [%eval] that follows each."""
    out: list[tuple[str, Eval | None]] = []
    for tok in TOKEN.findall(movetext):
        if tok.startswith("{"):
            if out and out[-1][1] is None:
                ev = parse_eval(tok)
                if ev is not None:
                    out[-1] = (out[-1][0], ev)
            continue
        if not SKIP.match(tok):
            out.append((tok.rstrip(GLYPHS), None))
    return out


def cp_white(ev: Eval) -> int:
    """Centipawns from White's view, clamped; a mate maps to the clamp."""
    pawns, mate = ev
    if mate is not None:
        return CLAMP_CP if mate > 0 else -CLAMP_CP
    return max(-CLAMP_CP, min(CLAMP_CP, round(pawns * 100)))


def is_train(row_id: int, share: float = TRAIN_SHARE) -> bool:
    """Deterministic 80/20 split by a splitmix64 hash of the row id."""
    z = (row_id + 0x9E3779B97F4A7C15) & MASK64
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK64
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK64
    z ^= z >> 31
    return (z >> 11) < share * (1 << 53)


def in_band(elo: int | None, band: tuple[int, int]) -> bool:
    return elo is not None and band[0] <= elo < band[1]


def pieces_in_key(key: str) -> int:
    """Pieces on the board other than the kings."""
    return sum(c.isalpha() for c in key.split(" ")[0]) - 2


# ------------------------------------------------------------------------------- per-chunk work

Q2_COLUMNS = {"cp": np.int16, "mate": np.bool_, "ply": np.int16, "stm_white": np.bool_,
              "pieces": np.int8, "y": np.float32, "band": np.bool_, "train": np.bool_}

MoveTotals = dict[tuple[str, str], tuple[str, int, int, int, int]]  # (from, uci) -> (to, games, white, draws, black)


def new_q1(band: tuple[int, int]) -> dict[str, np.ndarray]:
    elo_bins = -(-(band[1] - band[0]) // ELO_STEP)
    return {
        "games": np.zeros(2, np.int64),
        "valid_result": np.zeros(2, np.int64),
        "results": np.zeros((2, 3), np.int64),          # white win, draw, black win
        "band_sides": np.zeros((2, 4), np.int64),       # white only, black only, both, neither
        "evaluated": np.zeros((2, MAX_PLY + 1), np.int64),
        "plies": np.zeros((2, MAX_PLIES_HIST + 1), np.int64),
        "band_elo": np.zeros((2, elo_bins), np.int64),   # in-band players
        "opp_elo": np.zeros((2, len(OPP_EDGES) + 1), np.int64),
        "band_elo_sum": np.zeros(2, np.int64),
        "opp_elo_sum": np.zeros(2, np.int64),
        "opp_n": np.zeros(2, np.int64),
        "gap_sum": np.zeros(2, np.int64),
    }


@dataclass
class ChunkResult:
    q1: dict[str, np.ndarray]
    q2: dict[str, np.ndarray]
    train_moves: MoveTotals
    test_moves: MoveTotals
    games: tuple[int, int]            # train, test
    used: tuple[int, int]
    skipped: tuple[int, int]


@dataclass(frozen=True)
class Context:
    tree: EcoTree
    band: tuple[int, int]
    plies_past_eco: int
    keys: frozenset[str]


_ctx: Context | None = None


def _init_worker(ctx: Context) -> None:
    global _ctx
    _ctx = ctx


def restrict(counts: Counts, keys: frozenset[str]) -> MoveTotals:
    return {mid: (m.to_key, m.games, m.white, m.draws, m.black) for mid, m in counts.moves.items()
            if m.from_key in keys and m.to_key in keys}


def process_chunk(rows: list[tuple]) -> ChunkResult:
    ctx = _ctx
    band = ctx.band
    q1 = new_q1(band)
    q2: dict[str, list] = {name: [] for name in Q2_COLUMNS}
    splits: tuple[list[GameRow], list[GameRow]] = ([], [])
    for row_id, welo, belo, result, movetext in rows:
        train = is_train(row_id)
        moves = moves_with_evals(movetext or "")
        analysed = any(ev is not None for _, ev in moves)
        white_score = WHITE_SCORE.get(result)
        wb, bb = in_band(welo, band), in_band(belo, band)
        for g in ((0, 1) if analysed else (0,)):
            q1["games"][g] += 1
            if white_score is not None:
                q1["valid_result"][g] += 1
                q1["results"][g][{1.0: 0, 0.5: 1, 0.0: 2}[white_score]] += 1
            q1["band_sides"][g][0 if wb and not bb else 1 if bb and not wb else 2 if wb else 3] += 1
            q1["plies"][g][min(len(moves), MAX_PLIES_HIST)] += 1
            for elo, opp, inb in ((welo, belo, wb), (belo, welo, bb)):
                if not inb:
                    continue
                q1["band_elo"][g][min((elo - band[0]) // ELO_STEP, q1["band_elo"].shape[1] - 1)] += 1
                q1["band_elo_sum"][g] += elo
                if opp is not None:
                    q1["opp_elo"][g][int(np.searchsorted(OPP_EDGES, opp, side="right"))] += 1
                    q1["opp_elo_sum"][g] += opp
                    q1["opp_n"][g] += 1
                    q1["gap_sum"][g] += abs(opp - elo)
            for ply, (_, ev) in enumerate(moves[:MAX_PLY], start=1):
                if ev is not None:
                    q1["evaluated"][g][ply] += 1
        if analysed and white_score is not None:
            captures = 0
            for ply, (san, ev) in enumerate(moves, start=1):
                if "x" in san:
                    captures += 1
                if ev is None:
                    continue
                stm_white = ply % 2 == 0
                cpw = cp_white(ev)
                q2["cp"].append(cpw if stm_white else -cpw)
                q2["mate"].append(ev[1] is not None)
                q2["ply"].append(ply)
                q2["stm_white"].append(stm_white)
                q2["pieces"].append(max(0, 30 - captures))
                q2["y"].append(white_score if stm_white else 1.0 - white_score)
                q2["band"].append(wb if stm_white else bb)
                q2["train"].append(train)
        splits[0 if train else 1].append(GameRow(welo, belo, result, movetext or ""))
    counted = [count_games(games, ctx.tree, band, ctx.plies_past_eco) for games in splits]
    return ChunkResult(
        q1=q1,
        q2={name: np.asarray(values, dtype) for (name, dtype), values in zip(Q2_COLUMNS.items(), q2.values())},
        train_moves=restrict(counted[0], ctx.keys),
        test_moves=restrict(counted[1], ctx.keys),
        games=(len(splits[0]), len(splits[1])),
        used=(counted[0].games_used, counted[1].games_used),
        skipped=(counted[0].games_skipped, counted[1].games_skipped),
    )


# ------------------------------------------------------------------------------- reading + pooling


def game_files(pattern: str) -> list[str]:
    if "://" in pattern:
        raise ValueError("--games takes local files only (the sample is cached by the Build bundle workflow)")
    files = sorted(glob.glob(pattern))
    if not files:
        raise FileNotFoundError(f"no files match {pattern!r}")
    return files


def read_chunks(files: list[str], chunk: int) -> Iterator[list[tuple]]:
    """Rows (row id, WhiteElo, BlackElo, Result, movetext), streamed with fetchmany."""
    con = connect()
    for index, file in enumerate(files):
        reader = con.execute(
            "SELECT ?::BIGINT * 1000000000 + file_row_number, WhiteElo, BlackElo, Result, movetext "
            "FROM read_parquet(?, file_row_number = true)", [index, file])
        while rows := reader.fetchmany(chunk):
            yield rows


@dataclass
class Collected:
    q1: dict[str, np.ndarray]
    q2_parts: dict[int, dict[str, np.ndarray]] = field(default_factory=dict)
    train_moves: dict[tuple[str, str], list] = field(default_factory=dict)
    test_moves: dict[tuple[str, str], list] = field(default_factory=dict)
    games: list[int] = field(default_factory=lambda: [0, 0])
    used: list[int] = field(default_factory=lambda: [0, 0])
    skipped: list[int] = field(default_factory=lambda: [0, 0])

    def add(self, index: int, part: ChunkResult) -> None:
        for name, array in part.q1.items():
            self.q1[name] += array
        self.q2_parts[index] = part.q2
        for target, source in ((self.train_moves, part.train_moves), (self.test_moves, part.test_moves)):
            for mid, (to_key, *totals) in source.items():
                entry = target.setdefault(mid, [to_key, 0, 0, 0, 0])
                for i, value in enumerate(totals, start=1):
                    entry[i] += value
        for i in (0, 1):
            self.games[i] += part.games[i]
            self.used[i] += part.used[i]
            self.skipped[i] += part.skipped[i]

    def q2(self) -> dict[str, np.ndarray]:
        parts = [self.q2_parts[i] for i in sorted(self.q2_parts)]
        return {name: np.concatenate([p[name] for p in parts]) if parts else np.zeros(0, dtype)
                for name, dtype in Q2_COLUMNS.items()}


def collect(chunks: Iterable[list[tuple]], ctx: Context, workers: int) -> Collected:
    """Processes chunks with at most 2 x workers in flight; merges as results arrive."""
    out = Collected(new_q1(ctx.band))
    if workers <= 1:
        _init_worker(ctx)
        for index, rows in enumerate(chunks):
            out.add(index, process_chunk(rows))
        return out
    numbered = enumerate(chunks)
    with ProcessPoolExecutor(workers, initializer=_init_worker, initargs=(ctx,)) as pool:
        pending = {}

        def submit_next() -> None:
            item = next(numbered, None)
            if item is not None:
                pending[pool.submit(process_chunk, item[1])] = item[0]

        for _ in range(2 * workers):
            submit_next()
        while pending:
            done, _ = wait(pending, return_when=FIRST_COMPLETED)
            for future in done:
                out.add(pending.pop(future), future.result())
                submit_next()
    return out


# ------------------------------------------------------------------------------------ the curves


def expit(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -35.0, 35.0)))


def bucket_index(ply: np.ndarray) -> np.ndarray:
    return np.clip((ply.astype(np.int64) - 1) // 10, 0, len(BUCKETS) - 1)


PARAMS = {
    "b": ("k", "b_white", "b_black"),
    "c_ply": tuple(f"k_{lo}_{hi}" for lo, hi in BUCKETS) + ("b_white", "b_black"),
    "c_mat": ("k", "k_pieces", "b_white", "b_black"),
}
MODEL_NAMES = {
    "a": "Lichess curve, k = 0.00368208",
    "b": "logistic: k x cp + intercept by side to move",
    "c_ply": "logistic: k by ply bucket x cp + intercept by side to move",
    "c_mat": "logistic: (k + k_pieces x pieces/30) x cp + intercept by side to move",
}


def design(model: str, cp: np.ndarray, stm_white: np.ndarray, ply: np.ndarray, pieces: np.ndarray) -> np.ndarray:
    """Design matrix; cp enters in pawns (cp / 100), so k per centipawn = coefficient / 100."""
    x = np.clip(cp.astype(np.float64), -CLAMP_CP, CLAMP_CP) / 100.0
    w = stm_white.astype(np.float64)
    cols = {
        "b": lambda: [x],
        "c_ply": lambda: [x * (bucket_index(ply) == j) for j in range(len(BUCKETS))],
        "c_mat": lambda: [x, x * pieces.astype(np.float64) / 30.0],
    }[model]()
    return np.column_stack(cols + [w, 1.0 - w])


def predict(model: str, params: np.ndarray | None, cp, stm_white, ply, pieces) -> np.ndarray:
    """Expected score of the side to move."""
    cp = np.asarray(cp)
    if model == "a":
        return expit(LICHESS_K * np.clip(cp.astype(np.float64), -CLAMP_CP, CLAMP_CP))
    return expit(design(model, cp, np.asarray(stm_white), np.asarray(ply), np.asarray(pieces)) @ params)


def fit_logistic(model: str, data: dict[str, np.ndarray], idx: np.ndarray, max_iter: int = 100) -> np.ndarray | None:
    """Maximum likelihood (Newton with step halving) for fractional outcomes y in {0, 0.5, 1}."""
    if len(idx) == 0:
        return None
    p = len(PARAMS[model])
    beta = np.zeros(p)

    def evaluate(b: np.ndarray) -> tuple[float, np.ndarray, np.ndarray]:
        ll, grad, hess = 0.0, np.zeros(p), np.zeros((p, p))
        for start in range(0, len(idx), BLOCK):
            j = idx[start:start + BLOCK]
            X = design(model, data["cp"][j], data["stm_white"][j], data["ply"][j], data["pieces"][j])
            y = data["y"][j].astype(np.float64)
            mu = expit(X @ b)
            ll += float(np.sum(y * np.log(np.clip(mu, 1e-15, 1)) + (1 - y) * np.log(np.clip(1 - mu, 1e-15, 1))))
            grad += X.T @ (y - mu)
            hess += (X * (mu * (1 - mu))[:, None]).T @ X
        return ll, grad, hess

    ll, grad, hess = evaluate(beta)
    for _ in range(max_iter):
        step = np.linalg.solve(hess + 1e-9 * np.eye(p), grad)
        for _ in range(40):
            new_ll, new_grad, new_hess = evaluate(beta + step)
            if new_ll >= ll - 1e-9 * abs(ll):
                break
            step = step / 2
        beta = beta + step
        converged = np.max(np.abs(step)) < 1e-9 or abs(new_ll - ll) < 1e-12 * max(1.0, abs(ll))
        ll, grad, hess = new_ll, new_grad, new_hess
        if converged:
            break
    return beta


def row_metrics(p: np.ndarray, y: np.ndarray) -> dict:
    if len(y) == 0:
        return {"rows": 0, "log_loss": None, "brier": None}
    p = np.clip(p, EPS, 1 - EPS)
    y = y.astype(np.float64)
    return {"rows": int(len(y)),
            "log_loss": float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p))),
            "brier": float(np.mean((y - p) ** 2))}


def calibration(p: np.ndarray, y: np.ndarray, groups: int = 10) -> list[dict]:
    if len(y) == 0:
        return []
    order = np.argsort(p, kind="stable")
    return [{"decile": i + 1, "rows": int(len(part)), "predicted": float(np.mean(p[part])),
             "actual": float(np.mean(y[part]))}
            for i, part in enumerate(np.array_split(order, groups)) if len(part)]


def k_per_cp(model: str, params: np.ndarray | None) -> dict:
    """Named parameters, slopes per centipawn."""
    if params is None:
        return {}
    return {name: float(v / 100.0 if name.startswith("k") else v) for name, v in zip(PARAMS[model], params)}


def fit_curves(q2: dict[str, np.ndarray]) -> dict:
    """PE-Q2: models a, b, c_ply, c_mat on plies 1-40; model b per ply bucket (and 41+)."""
    base = q2["band"]
    train, test = q2["train"], ~q2["train"]
    main = base & (q2["ply"] <= MAX_PLY)
    tr, te = np.flatnonzero(main & train), np.flatnonzero(main & test)

    def cols(j):
        return q2["cp"][j], q2["stm_white"][j], q2["ply"][j], q2["pieces"][j]

    models, preds = {}, {}
    for model in ("a", "b", "c_ply", "c_mat"):
        params = None if model == "a" else fit_logistic(model, q2, tr)
        if model != "a" and params is None:
            models[model] = {"name": MODEL_NAMES[model], "params": {}, "train_rows": 0, "test": row_metrics(np.zeros(0), np.zeros(0))}
            continue
        p = predict(model, params, *cols(te))
        preds[model] = p
        models[model] = {"name": MODEL_NAMES[model], "params": k_per_cp(model, params),
                         "raw": None if params is None else [float(v) for v in params],
                         "train_rows": int(len(tr)), "test": row_metrics(p, q2["y"][te]),
                         "calibration": calibration(p, q2["y"][te])}
    fitted = [m for m in ("b", "c_ply", "c_mat") if models[m]["test"]["log_loss"] is not None]
    best = min(fitted, key=lambda m: models[m]["test"]["log_loss"]) if fitted else None

    scopes = [(f"{lo}-{hi}", lo, hi) for lo, hi in ((1, MAX_PLY),) + BUCKETS] + [(f"{MAX_PLY + 1}+", MAX_PLY + 1, 10**6)]
    by_bucket = []
    for label, lo, hi in scopes:
        scope = base & (q2["ply"] >= lo) & (q2["ply"] <= hi)
        s_tr, s_te = np.flatnonzero(scope & train), np.flatnonzero(scope & test)
        params = fit_logistic("b", q2, s_tr)
        named = k_per_cp("b", params)
        y_te = q2["y"][s_te]
        fitted_m = row_metrics(predict("b", params, *cols(s_te)), y_te) if params is not None else row_metrics(np.zeros(0), np.zeros(0))
        by_bucket.append({
            "plies": label, "train_rows": int(len(s_tr)), "test_rows": int(len(s_te)),
            "k": named.get("k"), "b_white": named.get("b_white"), "b_black": named.get("b_black"),
            "k_ratio": named["k"] / LICHESS_K if named else None,
            "log_loss_fitted": fitted_m["log_loss"], "log_loss_lichess": row_metrics(predict("a", None, *cols(s_te)), y_te)["log_loss"],
        })

    score_by_cp = []
    if models["b"]["params"]:
        raw = np.array(models["b"]["raw"])
        for cp in (0, 50, 100, 200, 300, 500, 1000):
            score_by_cp.append({"cp": cp, "lichess": float(predict("a", None, [cp], [True], [1], [30])[0]),
                                "b_white_to_move": float(predict("b", raw, [cp], [True], [1], [30])[0]),
                                "b_black_to_move": float(predict("b", raw, [cp], [False], [1], [30])[0])})
    return {"models": models, "best": best, "by_bucket": by_bucket, "score_by_cp": score_by_cp,
            "rows": {"evaluated_plies": int(len(base)), "band_side_to_move": int(base.sum()),
                     "train_1_40": int(len(tr)), "test_1_40": int(len(te))}}


# ------------------------------------------------------------------------------------- the bundle


@dataclass(frozen=True)
class Bundle:
    meta: dict[str, str]
    evals: dict[str, tuple[int | None, int | None]]   # evaluated keys -> (cp, mate), White's view
    keys: frozenset[str]
    ply: dict[str, int]                               # shortest path from the start in the move graph
    moves: dict[tuple[str, str], tuple[str, int, int, int, int]]

    @property
    def band(self) -> tuple[int, int]:
        low, high = self.meta["rating_band"].split("-")
        return int(low), int(high)


def load_bundle(path: Path) -> Bundle:
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "bundle.sqlite"
        raw.write_bytes(gzip.decompress(path.read_bytes()))
        db = sqlite3.connect(raw)
        meta = dict(db.execute("SELECT key, value FROM meta"))
        positions = db.execute("SELECT key, eval_cp, eval_mate FROM positions").fetchall()
        moves = db.execute("SELECT from_key, uci, to_key, games, white, draws, black FROM moves").fetchall()
        db.close()
    children: dict[str, list[str]] = {}
    for from_key, _, to_key, *_ in moves:
        children.setdefault(from_key, []).append(to_key)
    start = position_key(chess.Board())
    ply = {start: 0}
    queue = deque([start])
    while queue:
        key = queue.popleft()
        for child in children.get(key, ()):
            if child not in ply:
                ply[child] = ply[key] + 1
                queue.append(child)
    return Bundle(
        meta=meta,
        evals={k: (cp, mate) for k, cp, mate in positions if cp is not None or (mate is not None and mate != 0)},
        keys=frozenset(k for k, _, _ in positions),
        ply=ply,
        moves={(f, u): (t, g, w, d, b) for f, u, t, g, w, d, b in moves},
    )


def stm_cp(key: str, ev: tuple[int | None, int | None]) -> int:
    cp, mate = ev
    white = CLAMP_CP if (mate or 0) > 0 else -CLAMP_CP if mate else max(-CLAMP_CP, min(CLAMP_CP, cp))
    return white if key.split(" ")[1] == "w" else -white


# ------------------------------------------------------------------------- positions (PE-Q3/4/5)


def weighted_quantile(values: np.ndarray, weights: np.ndarray, q: float) -> float | None:
    if len(values) == 0 or weights.sum() == 0:
        return None
    order = np.argsort(values, kind="stable")
    cum = np.cumsum(weights[order])
    return float(values[order][np.searchsorted(cum, q * cum[-1])])


def position_metrics(p: np.ndarray, n: np.ndarray, sy: np.ndarray, sy2: np.ndarray) -> dict:
    """Per test game (positions weighted by test games) and per position (each weight 1)."""
    if len(n) == 0:
        return {"log_loss": None, "brier": None, "log_loss_per_position": None, "brier_per_position": None}
    p = np.clip(p, EPS, 1 - EPS)
    ll = -(sy * np.log(p) + (n - sy) * np.log(1 - p))
    br = sy2 - 2 * p * sy + n * p * p
    return {"log_loss": float(ll.sum() / n.sum()), "brier": float(br.sum() / n.sum()),
            "log_loss_per_position": float(np.mean(ll / n)), "brier_per_position": float(np.mean(br / n))}


def blend_beta(prior: np.ndarray, n_tr: np.ndarray, sy_tr: np.ndarray, m: float) -> np.ndarray:
    """Posterior mean with a beta prior of mean `prior` and strength m (m = inf: the prior)."""
    if math.isinf(m):
        return prior.copy()
    den = n_tr + m
    return np.where(den > 0, (sy_tr + m * prior) / np.where(den > 0, den, 1), prior)


def blend_ramp(prior: np.ndarray, n_tr: np.ndarray, sy_tr: np.ndarray, games: float) -> np.ndarray:
    """Observed score with weight min(1, n / games), the prior with the rest (games = inf: the prior)."""
    if math.isinf(games):
        return prior.copy()
    w = np.minimum(1.0, n_tr / games) if games > 0 else (n_tr > 0).astype(np.float64)
    obs = np.where(n_tr > 0, sy_tr / np.where(n_tr > 0, n_tr, 1), prior)
    return w * obs + (1 - w) * prior


def fit_strength(blend: Callable, prior, n_tr, sy_tr, n_te, sy_te, lo: float = -2.0, hi: float = 5.0) -> dict:
    """The strength maximising test log-likelihood: a log grid, refined by golden section; 0 and inf checked."""

    def ll(s: float) -> float:
        p = np.clip(blend(prior, n_tr, sy_tr, s), EPS, 1 - EPS)
        return float(np.sum(sy_te * np.log(p) + (n_te - sy_te) * np.log(1 - p)))

    total = float(n_te.sum())
    if total == 0:
        return {"best": None, "curve": []}
    grid = np.linspace(lo, hi, 71)
    values = [ll(10 ** g) for g in grid]
    i = int(np.argmax(values))
    a, b = grid[max(i - 1, 0)], grid[min(i + 1, len(grid) - 1)]
    ratio = (math.sqrt(5) - 1) / 2
    c, d = b - ratio * (b - a), a + ratio * (b - a)
    fc, fd = ll(10 ** c), ll(10 ** d)
    for _ in range(60):
        if fc > fd:
            b, d, fd = d, c, fc
            c = b - ratio * (b - a)
            fc = ll(10 ** c)
        else:
            a, c, fc = c, d, fd
            d = a + ratio * (b - a)
            fd = ll(10 ** d)
    best, best_ll = (10 ** c, fc) if fc > fd else (10 ** d, fd)
    for edge in (0.0, math.inf):
        if ll(edge) > best_ll:
            best, best_ll = edge, ll(edge)
    curve = [{"strength": s, "log_loss": -ll(s) / total} for s in STRENGTH_GRID]
    return {"best": best, "log_loss": -best_ll / total, "curve": curve}


def analyse_positions(bundle: Bundle, collected: Collected, curves: dict, opening_ply: int = OPENING_PLY,
                      min_games: int = MIN_GAMES, covered_share: float = COVERED_SHARE) -> dict:
    model = curves["best"]
    raw = np.array(curves["models"][model]["raw"]) if model else None

    keys = sorted(bundle.evals)
    index = {k: i for i, k in enumerate(keys)}
    stm_white = np.array([k.split(" ")[1] == "w" for k in keys])
    cp = np.array([stm_cp(k, bundle.evals[k]) for k in keys], dtype=np.float64)
    ply = np.array([bundle.ply.get(k, opening_ply + 1) for k in keys])
    pieces = np.array([pieces_in_key(k) for k in keys])
    lichess_stm = predict("a", None, cp, stm_white, ply, pieces) if keys else np.zeros(0)
    fit_stm = predict(model, raw, cp, stm_white, ply, pieces) if keys and model else np.full(len(keys), np.nan)

    def arrivals(moves: dict) -> dict[str, list[float]]:
        out: dict[str, list[float]] = {}
        for (from_key, _), (to_key, games, white, draws, black) in moves.items():
            wins = white if from_key.split(" ")[1] == "w" else black
            entry = out.setdefault(to_key, [0, 0.0, 0.0])
            entry[0] += games
            entry[1] += wins + draws / 2
            entry[2] += wins + draws / 4
        return out

    train_in, test_in = arrivals(collected.train_moves), arrivals(collected.test_moves)
    replies: dict[str, list[tuple[str, int]]] = {}
    for (from_key, _), (to_key, games, *_) in sorted(collected.train_moves.items()):
        replies.setdefault(from_key, []).append((to_key, games))
    train_total = sum(v[0] for v in train_in.values())
    constant = sum(v[1] for v in train_in.values()) / train_total if train_total else 0.5

    excluded = {"not_reached_by_bundle_moves": 0, "past_opening_ply": 0, "no_evaluation": 0, "no_test_games": 0}
    rows = []
    for key in sorted(bundle.keys):
        p = bundle.ply.get(key)
        if p is None:
            excluded["not_reached_by_bundle_moves"] += 1
            continue
        if p == 0 or p > opening_ply:
            excluded["past_opening_ply"] += p > opening_ply
            continue
        if key not in index:
            excluded["no_evaluation"] += 1
            continue
        te = test_in.get(key)
        if not te or te[0] == 0:
            excluded["no_test_games"] += 1
            continue
        i = index[key]
        tr = train_in.get(key, [0, 0.0, 0.0])
        reps = replies.get(key, [])
        n_rep = sum(g for _, g in reps)
        evaluated = [(index[y], g) for y, g in reps if y in index]
        n_eval = sum(g for _, g in evaluated)
        rep_lichess = sum(lichess_stm[j] * g for j, g in evaluated) / n_eval if n_eval else math.nan
        rep_fit = sum(fit_stm[j] * g for j, g in evaluated) / n_eval if n_eval else math.nan
        covered = [(y, g) for y, g in reps if n_rep >= min_games and g / n_rep >= covered_share]
        min_lichess = min((lichess_stm[index[y]] if y in index else -math.inf for y, _ in covered), default=math.inf)
        min_fit = min((fit_stm[index[y]] if y in index else -math.inf for y, _ in covered), default=math.inf)
        rows.append((te[0], te[1], te[2], tr[0], tr[1], 1 - lichess_stm[i], 1 - fit_stm[i],
                     n_rep, n_eval / n_rep if n_rep else 0.0, rep_lichess, rep_fit, min_lichess, min_fit))
    cols = np.array(rows, dtype=np.float64).reshape(-1, 13).T
    n_te, sy_te, sy2_te, n_tr, sy_tr, own_l, own_f, n_rep, eval_share, rep_l, rep_f, min_l, min_f = cols

    replies_used = (n_rep >= min_games) & (eval_share >= 0.5)
    iii = np.where(replies_used, rep_f, own_f)
    observed = np.where(n_tr > 0, sy_tr / np.where(n_tr > 0, n_tr, 1), 0.5)
    beta = fit_strength(blend_beta, iii, n_tr, sy_tr, n_te, sy_te)
    ramp = fit_strength(blend_ramp, iii, n_tr, sy_tr, n_te, sy_te, lo=0.0, hi=5.0)
    m = beta["best"] if beta["best"] is not None else math.inf
    ramp_games = ramp["best"] if ramp["best"] is not None else math.inf
    predictors = {
        "constant": np.full(len(n_te), constant),
        "i": own_l, "ii": own_f, "iii": iii, "iv": observed,
        "v": blend_beta(iii, n_tr, sy_tr, m), "vi": blend_ramp(iii, n_tr, sy_tr, ramp_games),
    }
    labels = {
        "constant": "train mean score of all positions (reference)",
        "i": "own eval, Lichess curve", "ii": f"own eval, fitted curve ({model})",
        "iii": f"replies by train share, fitted curve ({model})", "iv": "observed train score",
        "v": "beta-binomial: (iii) prior, strength m", "vi": "ramp: weight min(1, n/N) on (iv), rest (iii)",
        "V1": "DIRECTIVES 4.2 version 1 (three signals, Lichess curve)",
    }
    metrics = [{"predictor": name, "label": labels[name], **position_metrics(p, n_te, sy_te, sy2_te)}
               for name, p in predictors.items()]

    actual = np.where(n_te > 0, sy_te / np.where(n_te > 0, n_te, 1), 0.0)
    v1_s1 = np.where(n_rep >= min_games, np.where(eval_share >= 0.5, rep_l, -math.inf), own_l)
    v1_s2_ok = lambda t: (n_tr < min_games) | (observed >= t)
    stops = []
    for name in ("i", "ii", "iii", "iv", "v", "vi", "V1"):
        for target in TARGETS:
            for floor in FLOORS:
                if name == "V1":
                    mask = (v1_s1 >= target) & v1_s2_ok(target) & (min_l >= floor)
                else:
                    floor_min = min_l if name == "i" else min_f
                    mask = (predictors[name] >= target) & (floor_min >= floor)
                weights = n_te[mask]
                solid = mask & (n_te >= P10_MIN_GAMES)
                stops.append({
                    "rule": name, "target": target, "floor": floor, "positions": int(mask.sum()),
                    "test_games": int(weights.sum()),
                    "actual_mean": float((sy_te[mask]).sum() / weights.sum()) if weights.sum() else None,
                    "positions_p10": int(solid.sum()),
                    "actual_p10": weighted_quantile(actual[solid], n_te[solid], 0.10),
                })
    return {
        "fitted_model": model,
        "settings": {"opening_ply": opening_ply, "min_games": min_games, "covered_share": covered_share, "eps": EPS,
                     "p10_min_test_games": P10_MIN_GAMES},
        "positions": {
            "bundle_positions": len(bundle.keys), "evaluated": int(len(n_te)), "excluded": excluded,
            "test_games": int(n_te.sum()), "train_games": int(n_tr.sum()),
            "with_train_games": int((n_tr > 0).sum()),
            "replies_used": int(replies_used.sum()),
            "fallback_few_reply_games": int((n_rep < min_games).sum()),
            "fallback_evaluated_share_below_half": int(((n_rep >= min_games) & (eval_share < 0.5)).sum()),
            "with_covered_reply": int((min_l != math.inf).sum()),
            "covered_reply_without_eval": int((min_l == -math.inf).sum()),
        },
        "labels": labels,
        "metrics": metrics,
        "beta": beta, "ramp": ramp,
        "stops": stops,
    }


# ------------------------------------------------------------------------------------------- PE-Q1


def summarise_q1(q1: dict[str, np.ndarray], q2: dict[str, np.ndarray], band: tuple[int, int]) -> dict:
    groups = ("all", "analysed")
    reached = np.cumsum(q1["plies"][:, ::-1], axis=1)[:, ::-1]  # games with >= p plies (capped histogram)

    def share(a, b):
        return float(a / b) if b else None

    def median_plies(g):
        cum = np.cumsum(q1["plies"][g])
        return int(np.searchsorted(cum, cum[-1] / 2)) if cum[-1] else None

    coverage = [{"ply": p, "games_all": int(reached[0][p]), "evaluated_share_all": share(q1["evaluated"][0][p], reached[0][p]),
                 "games_analysed": int(reached[1][p]), "evaluated_share_analysed": share(q1["evaluated"][1][p], reached[1][p])}
                for p in range(1, MAX_PLY + 1)]
    ratings = []
    for g, name in enumerate(groups):
        players = int(q1["band_elo"][g].sum())
        ratings.append({
            "games": name, "count": int(q1["games"][g]),
            "white_only_in_band": share(q1["band_sides"][g][0], q1["games"][g]),
            "black_only_in_band": share(q1["band_sides"][g][1], q1["games"][g]),
            "both_in_band": share(q1["band_sides"][g][2], q1["games"][g]),
            "in_band_players": players,
            "mean_in_band_elo": share(q1["band_elo_sum"][g], players),
            "mean_opponent_elo": share(q1["opp_elo_sum"][g], q1["opp_n"][g]),
            "mean_abs_gap": share(q1["gap_sum"][g], q1["opp_n"][g]),
            "white_win": share(q1["results"][g][0], q1["valid_result"][g]),
            "draw": share(q1["results"][g][1], q1["valid_result"][g]),
            "black_win": share(q1["results"][g][2], q1["valid_result"][g]),
            "median_plies": median_plies(g),
        })
    elo_bins = [{"elo": f"{band[0] + i * ELO_STEP}-{min(band[0] + (i + 1) * ELO_STEP, band[1]) - 1}",
                 "players_all": int(q1["band_elo"][0][i]), "players_analysed": int(q1["band_elo"][1][i]),
                 "analysed_share": share(q1["band_elo"][1][i], q1["band_elo"][0][i])}
                for i in range(q1["band_elo"].shape[1])]
    edges = (None,) + OPP_EDGES + (None,)
    opp_bins = [{"opponent_elo": f"<{edges[i + 1]}" if edges[i] is None else f">={edges[i]}" if edges[i + 1] is None else f"{edges[i]}-{edges[i + 1] - 1}",
                 "players_all": int(q1["opp_elo"][0][i]), "players_analysed": int(q1["opp_elo"][1][i]),
                 "analysed_share": share(q1["opp_elo"][1][i], q1["opp_elo"][0][i])}
                for i in range(len(OPP_EDGES) + 1)]
    cp_dist = []
    for label, lo, hi in [(f"{lo}-{hi}", lo, hi) for lo, hi in BUCKETS] + [(f"{MAX_PLY + 1}+", MAX_PLY + 1, 10**6)]:
        sel = (q2["ply"] >= lo) & (q2["ply"] <= hi)
        a = np.abs(q2["cp"][sel].astype(np.int64))
        not_mate = a[~q2["mate"][sel]]
        q = np.percentile(not_mate, [10, 25, 50, 75, 90]) if len(not_mate) else [None] * 5
        cp_dist.append({"plies": label, "evals": int(sel.sum()), "mate_share": share(int(q2["mate"][sel].sum()), int(sel.sum())),
                        **{f"p{k}": (float(v) if v is not None else None) for k, v in zip((10, 25, 50, 75, 90), q)},
                        "ge_100": share(int((a >= 100).sum()), len(a)), "ge_300": share(int((a >= 300).sum()), len(a)),
                        "at_clamp": share(int((a >= CLAMP_CP).sum()), len(a))})
    return {"games": int(q1["games"][0]), "valid_result": int(q1["valid_result"][0]),
            "analysed": int(q1["games"][1]), "analysed_share": share(q1["games"][1], q1["games"][0]),
            "analysed_valid_result": int(q1["valid_result"][1]),
            "coverage": coverage, "ratings": ratings, "elo_bins": elo_bins, "opponent_bins": opp_bins,
            "abs_cp": cp_dist}


# ------------------------------------------------------------------------------------------- PE-Q6


def bundle_needs(curves: dict, positions: dict) -> dict:
    model = curves["best"]
    params = curves["models"][model]["params"] if model else {}
    m = positions["beta"]["best"]
    value = {"model": model, "cp_clamp": CLAMP_CP, "eval_scale": "cp",
             **{k: float(f"{v:.6g}") for k, v in params.items()},
             "m": None if m is None else ("inf" if math.isinf(m) else float(f"{m:.4g}"))}
    blob = json.dumps(value, separators=(",", ":"), sort_keys=True)
    rows = [
        {"item": "fitted curve parameters + m", "where": "meta key 'practical_eval' (JSON)", "values": len(value), "bytes": len(blob)},
        {"item": "reply shares at the band", "where": "moves.games (schema v1)", "values": 0, "bytes": 0},
        {"item": "reply evaluations", "where": "positions.eval_cp / eval_mate (schema v1)", "values": 0, "bytes": 0},
        {"item": "observed score (signal 2)", "where": "moves.white / draws / black into the position (schema v1)", "values": 0, "bytes": 0},
        {"item": "ply bucket (c_ply)", "where": "derived from the path in the app", "values": 0, "bytes": 0},
        {"item": "pieces (c_mat)", "where": "derived from the position key in the app", "values": 0, "bytes": 0},
    ]
    return {"meta_value": blob, "rows": rows, "total_new_bytes": len(blob) + len("practical_eval")}


# ------------------------------------------------------------------------------------------ report


def fmt(v, digits: int = 4) -> str:
    if v is None:
        return "n/a"
    if isinstance(v, str):
        return v
    if isinstance(v, (bool, np.bool_)):
        return str(bool(v))
    if isinstance(v, (int, np.integer)):
        return f"{int(v):,}"
    if math.isinf(v):
        return "inf"
    if math.isnan(v):
        return "n/a"
    if v != 0 and abs(v) < 0.01:
        return f"{v:.4g}"
    return f"{v:.{digits}f}"


def table(headers: list[str], rows: list[list]) -> str:
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(fmt(v) for v in row) + " |" for row in rows]
    return "\n".join(lines)


def render(results: dict) -> str:
    q1, q2, pos, q6, run = results["q1"], results["q2"], results["positions"], results["q6"], results["run"]
    out = ["# Practical evaluation spike: tables", "",
           "- PE-Q1: tables Q1.1-Q1.6",
           "- PE-Q2: tables Q2.1-Q2.4",
           "- PE-Q3: tables Q3.1-Q3.2 (and Q4.2 rows v, vi)",
           "- PE-Q4: tables Q4.1-Q4.2",
           "- PE-Q5: table Q5.1",
           "- PE-Q6: table Q6.1",
           "- PE-Q7: no table (needs imported games)", ""]

    def section(title: str, body: str) -> None:
        out.extend([f"## {title}", "", body, ""])

    section("Run", table(["item", "value"], [[k, v if not isinstance(v, (dict, list)) else json.dumps(v)] for k, v in run.items()]))
    section("Q1.1 Games", table(["games", "count"], [
        ["sampled", q1["games"]], ["with result 1-0, 0-1 or 1/2-1/2", q1["valid_result"]],
        ["analysed (any [%eval])", q1["analysed"]], ["analysed share", q1["analysed_share"]],
        ["analysed with result", q1["analysed_valid_result"]],
        ["PE-Q2 rows: evaluated plies (all sides)", q2["rows"]["evaluated_plies"]],
        ["PE-Q2 rows: side to move in band", q2["rows"]["band_side_to_move"]],
        ["PE-Q2 rows: train, plies 1-40", q2["rows"]["train_1_40"]],
        ["PE-Q2 rows: test, plies 1-40", q2["rows"]["test_1_40"]]]))
    section("Q1.2 Evaluation coverage by ply", table(
        ["ply", "games (all)", "with eval (all)", "games (analysed)", "with eval (analysed)"],
        [[c["ply"], c["games_all"], c["evaluated_share_all"], c["games_analysed"], c["evaluated_share_analysed"]] for c in q1["coverage"]]))
    section("Q1.3 |cp| by ply bucket (analysed games, all sides; cp clamped at 1000)", table(
        ["plies", "evals", "mate share", "p10", "p25", "p50", "p75", "p90", "share >= 100", "share >= 300", "share at clamp"],
        [[r["plies"], r["evals"], r["mate_share"], r["p10"], r["p25"], r["p50"], r["p75"], r["p90"], r["ge_100"], r["ge_300"], r["at_clamp"]] for r in q1["abs_cp"]]))
    section("Q1.4 Ratings and results: all vs analysed games", table(
        ["games", "count", "white only in band", "black only in band", "both in band", "in-band players", "mean in-band Elo",
         "mean opponent Elo", "mean abs gap", "white win", "draw", "black win", "median plies"],
        [[r["games"], r["count"], r["white_only_in_band"], r["black_only_in_band"], r["both_in_band"], r["in_band_players"],
          r["mean_in_band_elo"], r["mean_opponent_elo"], r["mean_abs_gap"], r["white_win"], r["draw"], r["black_win"], r["median_plies"]]
         for r in q1["ratings"]]))
    section("Q1.5 In-band players by Elo", table(["Elo", "players (all)", "players (analysed)", "analysed share"],
                                                 [[r["elo"], r["players_all"], r["players_analysed"], r["analysed_share"]] for r in q1["elo_bins"]]))
    section("Q1.6 Opponents of in-band players by Elo", table(["opponent Elo", "players (all)", "players (analysed)", "analysed share"],
                                                              [[r["opponent_elo"], r["players_all"], r["players_analysed"], r["analysed_share"]] for r in q1["opponent_bins"]]))

    models = q2["models"]
    section("Q2.1 Expected score of the side to move, plies 1-40, test split", table(
        ["model", "form", "train rows", "test rows", "log-loss", "Brier", "parameters (k per cp)"],
        [[m, models[m]["name"], models[m]["train_rows"], models[m]["test"]["rows"], models[m]["test"]["log_loss"], models[m]["test"]["brier"],
          "; ".join(f"{k}={fmt(v)}" for k, v in models[m]["params"].items()) or "-"] for m in models]
        + [["best fitted", q2["best"] or "n/a", "", "", "", "", ""]]))
    section("Q2.2 Fitted k (model b) vs Lichess k = 0.00368208, by ply bucket", table(
        ["plies", "train rows", "test rows", "k", "k / Lichess k", "b_white", "b_black", "test log-loss fitted", "test log-loss Lichess"],
        [[r["plies"], r["train_rows"], r["test_rows"], r["k"], r["k_ratio"], r["b_white"], r["b_black"], r["log_loss_fitted"], r["log_loss_lichess"]]
         for r in q2["by_bucket"]]))
    section("Q2.3 Expected score by cp for the side to move", table(
        ["cp", "Lichess", "model b, white to move", "model b, black to move"],
        [[r["cp"], r["lichess"], r["b_white_to_move"], r["b_black_to_move"]] for r in q2["score_by_cp"]]))
    cal_rows = []
    for m, info in models.items():
        for c in info.get("calibration", []):
            cal_rows.append([m, c["decile"], c["rows"], c["predicted"], c["actual"], c["actual"] - c["predicted"]])
    section("Q2.4 Calibration on the test split (deciles of predicted score)", table(
        ["model", "decile", "rows", "mean predicted", "mean actual", "actual - predicted"], cal_rows))

    p = pos["positions"]
    section("Q4.1 Opening positions (bundle, ply 1-30, with evaluation, test games >= 1)", table(["item", "value"], [
        ["fitted curve used", pos["fitted_model"] or "n/a"], ["bundle positions", p["bundle_positions"]],
        ["positions compared", p["evaluated"]], ["test games through them (sum)", p["test_games"]],
        ["train games through them (sum)", p["train_games"]], ["with train games", p["with_train_games"]],
        ["(iii) from replies", p["replies_used"]], ["(iii) fallback: reply games < minGames", p["fallback_few_reply_games"]],
        ["(iii) fallback: evaluated replies < half", p["fallback_evaluated_share_below_half"]],
        ["with a covered reply", p["with_covered_reply"]], ["with a covered reply without eval", p["covered_reply_without_eval"]],
        *[[f"excluded: {k.replace('_', ' ')}", v] for k, v in p["excluded"].items()],
        *[[f"setting: {k.replace('_', ' ')}", v] for k, v in pos["settings"].items()]]))
    section("Q4.2 Predictors of the mover's test score", table(
        ["predictor", "definition", "log-loss per test game", "Brier per test game", "log-loss per position", "Brier per position"],
        [[r["predictor"], r["label"], r["log_loss"], r["brier"], r["log_loss_per_position"], r["brier_per_position"]] for r in pos["metrics"]]))
    for key, title, name in (("beta", "Q3.1 Beta-binomial strength m (prior: iii) vs test log-loss", "m"),
                             ("ramp", "Q3.2 Ramp games N (weight min(1, n/N) on observed) vs test log-loss", "N")):
        fit = pos[key]
        rows = [[c["strength"], c["log_loss"]] for c in fit["curve"]] + [[f"fitted {name} = {fmt(fit['best'])}", fit.get("log_loss")]]
        section(title, table([name, "log-loss per test game"], rows))
    section("Q5.1 Stop rule by predictor, target and floor (actual = mover's test score in stopped positions)", table(
        ["rule", "target", "floor", "positions", "test games", "actual mean", "positions with >= 20 test games", "actual p10 of those (game-weighted)"],
        [[s["rule"], s["target"], s["floor"], s["positions"], s["test_games"], s["actual_mean"], s["positions_p10"], s["actual_p10"]] for s in pos["stops"]]))
    section("Q6.1 Bundle needs for V2", table(["item", "where", "values", "bytes"], [[r["item"], r["where"], r["values"], r["bytes"]] for r in q6["rows"]])
            + f"\n\nmeta value: `{q6['meta_value']}`")
    return "\n".join(out)


def jsonable(obj):
    if isinstance(obj, dict):
        return {str(k): jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [jsonable(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        v = float(obj)
        return "inf" if math.isinf(v) else None if math.isnan(v) else v
    if isinstance(obj, np.bool_):
        return bool(obj)
    return obj


# -------------------------------------------------------------------------------------------- main


def run(games: str, bundle_path: Path, out: Path, workers: int | None = None, chunk: int = CHUNK) -> dict:
    timings: dict[str, float] = {}
    clock = time.monotonic()

    def lap(step: str) -> None:
        nonlocal clock
        timings[step] = round(time.monotonic() - clock, 2)
        clock = time.monotonic()
        print(f"[{step}] done in {timings[step]} s", flush=True)

    files = game_files(games)
    bundle = load_bundle(bundle_path)
    band = bundle.band
    ctx = Context(build_eco_tree(load_eco_lines(ECO_DIR)), band, int(bundle.meta["plies_past_eco"]), bundle.keys)
    lap("load")

    workers = workers or os.cpu_count() or 1
    collected = collect(read_chunks(files, chunk), ctx, workers)
    q2_rows = collected.q2()
    print(f"replay: {sum(collected.games):,} games ({collected.games[0]:,} train, {collected.games[1]:,} test), "
          f"{len(q2_rows['y']):,} evaluated plies", flush=True)
    lap("replay")

    q1 = summarise_q1(collected.q1, q2_rows, band)
    curves = fit_curves(q2_rows)
    lap("fit")
    positions = analyse_positions(bundle, collected, curves)
    lap("positions")
    q6 = bundle_needs(curves, positions)

    results = {
        "run": {
            "games_files": len(files), "games_read": sum(collected.games),
            "train_games": collected.games[0], "test_games": collected.games[1],
            "replayed_train_used": collected.used[0], "replayed_test_used": collected.used[1],
            "replayed_skipped": sum(collected.skipped),
            "bundle": bundle_path.name, "bundle_month": bundle.meta.get("month"), "bundle_band": bundle.meta.get("rating_band"),
            "bundle_time_control": bundle.meta.get("time_control"), "bundle_games_sampled": bundle.meta.get("games_sampled"),
            "bundle_min_position_games": bundle.meta.get("min_position_games"),
            "sample_matches_bundle": str(sum(collected.games)) == bundle.meta.get("games_sampled"),
            "train_share": TRAIN_SHARE, "cp_clamp": CLAMP_CP, "lichess_k": LICHESS_K, "workers": workers,
        },
        "q1": q1, "q2": curves, "positions": positions, "q6": q6,
    }
    lap("summarise")
    results["seconds"] = timings
    results = jsonable(results)
    out.mkdir(parents=True, exist_ok=True)
    (out / "results.json").write_text(json.dumps(results, indent=1, sort_keys=True) + "\n")
    (out / "report.md").write_text(render(results) + "\n")
    print(f"wrote {out / 'report.md'} and {out / 'results.json'}", flush=True)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--games", required=True, help="glob of local games Parquet files (the cached sample)")
    parser.add_argument("--bundle", type=Path, required=True, help="bundle built from the same sample")
    parser.add_argument("--out", type=Path, required=True, help="output directory for report.md and results.json")
    parser.add_argument("--workers", type=int, default=None, help="processes for replay (default: CPU count)")
    parser.add_argument("--chunk", type=int, default=CHUNK, help=f"games per task (default {CHUNK:,})")
    args = parser.parse_args()
    run(args.games, args.bundle, args.out, args.workers, args.chunk)


if __name__ == "__main__":
    main()
