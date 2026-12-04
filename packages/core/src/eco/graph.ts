import { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { makeUci } from 'chessops/util';
import { positionKey, type PositionKey } from '../position-key';
import { parseSanLenient } from '../replay';
import { err, ok, type Result } from '../result';
import type { EcoLine } from './parse';

export interface EcoEdge {
  /** Canonical SAN, as chessops writes it. */
  san: string;
  uci: string;
  to: PositionKey;
}

export interface EcoNode {
  key: PositionKey;
  /** Shortest distance from the start position, in plies. */
  ply: number;
  /** Outgoing moves, unique by UCI. */
  edges: EcoEdge[];
  /** Positions with a move to this one, unique. */
  parents: PositionKey[];
  /** The named line that ends here, if any. */
  opening?: EcoLine;
}

export interface EcoGraph {
  root: PositionKey;
  nodes: ReadonlyMap<PositionKey, EcoNode>;
}

export type EcoBuildError =
  | { kind: 'illegal-move'; file: string; line: number; ply: number; san: string }
  | { kind: 'duplicate-end'; key: PositionKey; lines: [EcoLine, EcoLine] };

/** Replays every line into one position graph; positions reached by several move orders are one node. */
export function buildEcoGraph(lines: readonly EcoLine[]): Result<EcoGraph, EcoBuildError> {
  const root = positionKey(Chess.default());
  const nodes = new Map<PositionKey, EcoNode>([[root, { key: root, ply: 0, edges: [], parents: [] }]]);

  for (const line of lines) {
    const pos = Chess.default();
    let node = nodes.get(root)!;
    for (const [i, san] of line.sans.entries()) {
      const move = parseSanLenient(pos, san);
      if (!move) return err({ kind: 'illegal-move', ...line.source, ply: i + 1, san });
      const edgeSan = makeSan(pos, move);
      pos.play(move);
      const key = positionKey(pos);
      let child = nodes.get(key);
      if (!child) {
        child = { key, ply: i + 1, edges: [], parents: [] };
        nodes.set(key, child);
      }
      child.ply = Math.min(child.ply, i + 1);
      const uci = makeUci(move);
      if (!node.edges.some((e) => e.uci === uci)) node.edges.push({ san: edgeSan, uci, to: key });
      if (!child.parents.includes(node.key)) child.parents.push(node.key);
      node = child;
    }
    if (node.opening) return err({ kind: 'duplicate-end', key: node.key, lines: [node.opening, line] });
    node.opening = line;
  }
  return ok({ root, nodes });
}
