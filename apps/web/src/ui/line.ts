import { keyAfterMoves, type EcoGraph } from '@opening-trainer/core';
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
