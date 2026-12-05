"""Replay sampled games and count moves in the bundle's scope (shaping doc, part P5)."""

from collections.abc import Iterable
from dataclasses import dataclass, field

import chess

from opening_pipeline.eco import EcoTree
from opening_pipeline.keys import position_key
from opening_pipeline.movetext import sans_from_movetext


@dataclass(frozen=True)
class GameRow:
    white_elo: int | None
    black_elo: int | None
    result: str
    movetext: str


@dataclass
class MoveCount:
    from_key: str
    uci: str
    san: str
    to_key: str
    games: int = 0
    white: int = 0
    draws: int = 0
    black: int = 0


@dataclass
class Counts:
    positions: dict[str, int] = field(default_factory=dict)
    moves: dict[tuple[str, str], MoveCount] = field(default_factory=dict)
    games_used: int = 0
    games_skipped: int = 0


RESULT_FIELD = {"1-0": "white", "1/2-1/2": "draws", "0-1": "black"}


def count_games(games: Iterable[GameRow], tree: EcoTree, band: tuple[int, int], plies_past_eco: int) -> Counts:
    """Counts in-scope positions (every game) and in-band moves (DIRECTIVES.md §4.1, shaping doc P5).

    A position is in scope while it is on the ECO tree or at most `plies_past_eco` plies past the
    last ECO position on the game's path. A move counts when both ends are in scope and its mover's
    Elo is in [band[0], band[1]). Each game counts once per position and once per move. A game with
    an unparseable move inside the scope is skipped entirely.
    """
    counts = Counts()
    for game in games:
        walked = _walk(game, tree, band, plies_past_eco)
        if walked is None:
            counts.games_skipped += 1
            continue
        positions, moves = walked
        counts.games_used += 1
        for key in positions:
            counts.positions[key] = counts.positions.get(key, 0) + 1
        for (from_key, uci), (san, to_key) in moves.items():
            entry = counts.moves.setdefault((from_key, uci), MoveCount(from_key, uci, san, to_key))
            entry.games += 1
            if game.result in RESULT_FIELD:
                name = RESULT_FIELD[game.result]
                setattr(entry, name, getattr(entry, name) + 1)
    return counts


def _walk(game: GameRow, tree: EcoTree, band: tuple[int, int], plies_past_eco: int):
    """In-scope positions and in-band moves of one game, each once; None if a move cannot be played."""
    board = chess.Board()
    from_key = position_key(board)
    distance = 0  # plies since the last ECO position on this game's path; the start is on the tree
    positions = {from_key}
    moves: dict[tuple[str, str], tuple[str, str]] = {}
    for san in sans_from_movetext(game.movetext):
        try:
            move = board.parse_san(san)
        except ValueError:
            return None
        elo = game.white_elo if board.turn == chess.WHITE else game.black_elo
        canonical = board.san(move)
        board.push(move)
        to_key = position_key(board)
        to_distance = 0 if to_key in tree.keys else distance + 1
        if to_distance > plies_past_eco:
            break
        positions.add(to_key)
        if elo is not None and band[0] <= elo < band[1]:
            moves.setdefault((from_key, move.uci()), (canonical, to_key))
        from_key, distance = to_key, to_distance
    return positions, moves


def merge_counts(parts: Iterable[Counts]) -> Counts:
    """Sums counts from chunks of games; the result equals counting all the games at once."""
    total = Counts()
    for part in parts:
        total.games_used += part.games_used
        total.games_skipped += part.games_skipped
        for key, games in part.positions.items():
            total.positions[key] = total.positions.get(key, 0) + games
        for move_id, move in part.moves.items():
            entry = total.moves.setdefault(move_id, MoveCount(move.from_key, move.uci, move.san, move.to_key))
            entry.games += move.games
            entry.white += move.white
            entry.draws += move.draws
            entry.black += move.black
    return total
