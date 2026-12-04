import { Chess, type Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { positionKey, type PositionKey } from './position-key';
import { err, ok, type Result } from './result';

export interface ReplayError {
  /** 1-based ply of the move that could not be played. */
  ply: number;
  san: string;
  reason: string;
}

/**
 * Plays SAN moves from `from` (default: start position) on a copy.
 * Check, mate and annotation suffixes (`+`, `#`, `!`, `?`) are ignored.
 */
export function replaySan(sans: readonly string[], from: Position = Chess.default()): Result<Position, ReplayError> {
  const pos = from.clone();
  for (const [i, san] of sans.entries()) {
    const move = parseSan(pos, san.replace(/[+#!?]+$/, ''));
    if (!move) return err({ ply: i + 1, san, reason: 'not a legal move in this position' });
    pos.play(move);
  }
  return ok(pos);
}

export function keyAfterMoves(sans: readonly string[], from?: Position): Result<PositionKey, ReplayError> {
  const replayed = replaySan(sans, from);
  return replayed.ok ? ok(positionKey(replayed.value)) : replayed;
}
