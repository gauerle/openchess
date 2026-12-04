import { Chess, type Position } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { err, ok, type Result } from './result';

/**
 * A position key (DIRECTIVES.md §4.1): piece placement, side to move, castling
 * rights and the en passant square only when a capture is legal; no move counters.
 */
export type PositionKey = string & { readonly __brand: 'PositionKey' };

export interface KeyError {
  input: string;
  reason: string;
}

/** The one function that produces position keys. */
export function positionKey(pos: Position): PositionKey {
  // toSetup() keeps the en passant square only when a legal capture exists.
  return makeFen(pos.toSetup(), { epd: true }) as PositionKey;
}

/**
 * Turns a standard-chess FEN (6 fields) or a key (4 fields) into the position key,
 * validating the position. Variant FENs are rejected.
 */
export function normaliseKey(fen: string): Result<PositionKey, KeyError> {
  const setup = parseFen(fen.trim().split(/\s+/).join(' '));
  if (setup.isErr) return err({ input: fen, reason: `invalid FEN: ${setup.error.message}` });
  if (setup.value.pockets || setup.value.remainingChecks) {
    return err({ input: fen, reason: 'variant FEN (pockets or check counters); only standard chess is supported' });
  }
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return err({ input: fen, reason: `impossible position: ${pos.error.message}` });
  return ok(positionKey(pos.value));
}
