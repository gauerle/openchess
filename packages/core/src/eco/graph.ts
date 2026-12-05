import { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { positionKey, type PositionKey } from '../position-key';
import { parseSanLenient } from '../replay';
import { err, ok, type Result } from '../result';
import { standardUci } from '../uci';
import type { EcoLine } from './parse';

export interface EcoEdge {
  /** Canonical SAN, as chessops writes it. */
  san: string;
  /** Standard UCI: castling is the king's two-square move (e1g1), see `uci.ts`. */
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
      const uci = standardUci(pos, move);
      pos.play(move);
      const key = positionKey(pos);
      let child = nodes.get(key);
      if (!child) {
        child = { key, ply: Infinity, edges: [], parents: [] };
        nodes.set(key, child);
      }
      if (!node.edges.some((e) => e.uci === uci)) node.edges.push({ san: edgeSan, uci, to: key });
      if (!child.parents.includes(node.key)) child.parents.push(node.key);
      node = child;
    }
    if (node.opening) return err({ kind: 'duplicate-end', key: node.key, lines: [node.opening, line] });
    node.opening = line;
  }
  assignShortestPlies(nodes, root);
  return ok({ root, nodes });
}

/**
 * A name lookup over the graph: the name of the ECO line ending exactly at `key`, if any. An empty
 * name counts as no name.
 */
export function ecoNameAt(eco: EcoGraph): (key: PositionKey) => string | undefined {
  return (key) => eco.nodes.get(key)?.opening?.name || undefined;
}

/** Sets every node's `ply` to its shortest distance from `root`, breadth-first over the edges. */
function assignShortestPlies(nodes: Map<PositionKey, EcoNode>, root: PositionKey): void {
  for (const node of nodes.values()) node.ply = Infinity;
  const rootNode = nodes.get(root)!;
  rootNode.ply = 0;
  const queue = [rootNode];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head]!;
    for (const edge of node.edges) {
      const child = nodes.get(edge.to)!;
      if (child.ply === Infinity) {
        child.ply = node.ply + 1;
        queue.push(child);
      }
    }
  }
}
