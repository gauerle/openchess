"""The ECO tree, replayed from the TSVs vendored in packages/core/data/eco (never a copy)."""

import re
from dataclasses import dataclass
from pathlib import Path

import chess

from opening_pipeline.keys import position_key

HEADER = "eco\tname\tpgn"
MOVE_NUMBER = re.compile(r"^\d+\.+$")


@dataclass(frozen=True)
class EcoLine:
    eco: str
    name: str
    sans: tuple[str, ...]
    file: str
    line: int  # 1-based; the header is line 1


@dataclass(frozen=True)
class EcoTree:
    keys: frozenset[str]
    parents: dict[str, frozenset[str]]


def load_eco_lines(eco_dir: Path) -> list[EcoLine]:
    lines = []
    for path in sorted(eco_dir.glob("*.tsv")):
        rows = path.read_text(encoding="utf-8").splitlines()
        if rows[0] != HEADER:
            raise ValueError(f"{path.name}:1: expected header {HEADER!r}")
        for number, row in enumerate(rows[1:], start=2):
            if not row:
                continue
            eco, name, pgn = row.split("\t")
            sans = tuple(tok for tok in pgn.split() if not MOVE_NUMBER.match(tok))
            lines.append(EcoLine(eco, name, sans, path.name, number))
    return lines


def build_eco_tree(lines: list[EcoLine]) -> EcoTree:
    """Every position along every line (start included); transpositions are one key."""
    start = position_key(chess.Board())
    keys = {start}
    parents: dict[str, set[str]] = {start: set()}
    for line in lines:
        board = chess.Board()
        previous = start
        for san in line.sans:
            board.push_san(san)
            key = position_key(board)
            keys.add(key)
            parents.setdefault(key, set()).add(previous)
            previous = key
    return EcoTree(frozenset(keys), {k: frozenset(v) for k, v in parents.items()})
