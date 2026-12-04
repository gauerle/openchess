import { Chess, type Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { positionKey, type PositionKey } from './position-key';
import { err, ok, type Result } from './result';

export interface ReplayError {
  /** 1-based ply of the move that could not be played. */
  ply: number;
  san: string;
  reason: string;
}

/**
 * Parses one SAN move, ignoring check, mate and annotation suffixes (`+`, `#`, `!`, `?`)
 * and accepting castling written with zeros (`0-0`, `0-0-0`).
 */
export function parseSanLenient(pos: Position, san: string): Move | undefined {
  const bare = san.replace(/[+#!?]+$/, '');
  return parseSan(pos, bare === '0-0' ? 'O-O' : bare === '0-0-0' ? 'O-O-O' : bare);
}

/**
 * Plays SAN moves from `from` (default: start position) on a copy.
 * Check, mate and annotation suffixes (`+`, `#`, `!`, `?`) are ignored.
 */
export function replaySan(sans: readonly string[], from: Position = Chess.default()): Result<Position, ReplayError> {
  const pos = from.clone();
  for (const [i, san] of sans.entries()) {
    const move = parseSanLenient(pos, san);
    if (!move) return err({ ply: i + 1, san, reason: 'not a legal move in this position' });
    pos.play(move);
  }
  return ok(pos);
}

export function keyAfterMoves(sans: readonly string[], from?: Position): Result<PositionKey, ReplayError> {
  const replayed = replaySan(sans, from);
  return replayed.ok ? ok(positionKey(replayed.value)) : replayed;
}
