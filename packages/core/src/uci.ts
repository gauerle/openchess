import { normalizeMove, type Position } from 'chessops/chess';
import type { Move } from 'chessops/types';
import { makeUci, parseUci, squareFile, squareRank } from 'chessops/util';

/*
 * One UCI convention across core: standard UCI, as the bundle writes it (python-chess).
 * Castling is the king's two-square move (e1g1, e1c1, e8g8, e8c8), not chessops'
 * king-takes-rook form (e1h1); promotions end with the piece letter (a7a8q).
 */

/** The standard UCI of `move`, a legal move in `pos` as chessops represents it. */
export function standardUci(pos: Position, move: Move): string {
  if (!('from' in move) || pos.board.getRole(move.from) !== 'king') return makeUci(move);
  const fileStep = squareFile(move.to) - squareFile(move.from);
  if (Math.abs(fileStep) < 2) return makeUci(move);
  return makeUci({ from: move.from, to: squareRank(move.from) * 8 + (fileStep > 0 ? 6 : 2) });
}

/**
 * Accepts UCI in either castling convention (e1g1 or e1h1), plus promotions, and returns the
 * standard form; `undefined` when the text is not UCI or the move is not legal in `pos`.
 */
export function normaliseUci(pos: Position, uci: string): string | undefined {
  const parsed = parseUci(uci);
  if (!parsed) return undefined;
  const move = normalizeMove(pos, parsed);
  return pos.isLegal(move) ? standardUci(pos, move) : undefined;
}
