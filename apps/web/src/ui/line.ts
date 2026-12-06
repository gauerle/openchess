import { keyAfterMoves, playFromKey, positionKey, type EcoGraph, type PositionKey } from '@opening-trainer/core';
import { Chess } from 'chessops/chess';
import type { Key } from '@lichess-org/chessground/types';

/** One board position along a line: the FEN and the squares of the move that led to it. */
export interface LineFrame {
  fen: string;
  lastMove?: [Key, Key];
}

/** The positions of an ECO line from the start, one per move; the moves are read from the graph's edges. */
export function lineFrames(graph: EcoGraph, sans: readonly string[]): LineFrame[] {
  const frames: LineFrame[] = [{ fen: graph.root }];
  let from = graph.root;
  for (let ply = 1; ply <= sans.length; ply++) {
    const key = keyAfterMoves(sans.slice(0, ply));
    if (!key.ok) break;
    const edge = graph.nodes.get(from)?.edges.find((e) => e.to === key.value);
    frames.push(
      edge ? { fen: key.value, lastMove: [edge.uci.slice(0, 2) as Key, edge.uci.slice(2, 4) as Key] } : { fen: key.value },
    );
    from = key.value;
  }
  return frames;
}

/**
 * Replays UCI moves from the start, up to the first that is not legal: the moves (standard UCI,
 * with SAN) and the key of every position on the way, the start first.
 */
export function walkLine(ucis: readonly string[]): { moves: { uci: string; san: string }[]; keys: PositionKey[] } {
  const keys = [positionKey(Chess.default())];
  const moves: { uci: string; san: string }[] = [];
  for (const uci of ucis) {
    const played = playFromKey(keys.at(-1)!, uci);
    if (!played) break;
    moves.push({ uci: played.uci, san: played.san });
    keys.push(played.to);
  }
  return { moves, keys };
}
