"""Position keys (DIRECTIVES.md §4.1), the same rules as core's positionKey()."""

import chess


def position_key(board: chess.Board) -> str:
    """Placement, side to move, cleaned castling rights, en passant only when a capture is legal."""
    return board.epd()  # python-chess defaults: en_passant="legal", castling rights cleaned
