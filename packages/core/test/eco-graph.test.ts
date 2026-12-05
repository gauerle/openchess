import { beforeAll, describe, expect, it } from 'vitest';
import { buildEcoGraph, ecoNameAt, keyAfterMoves, sansFromMovetext, type EcoGraph, type EcoLine, type PositionKey } from '../src/index';
import { loadVendoredEco } from './eco-data';

/** A hand-made line for tests: neutral names, code X00. */
function line(name: string, pgn: string, lineNo = 2, file = 't.tsv'): EcoLine {
  return { eco: 'X00', name, pgn, sans: sansFromMovetext(pgn), source: { file, line: lineNo } };
}

const transposed = 'rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq -' as PositionKey;

/** The key after `sans` from the start position; throws if a move is illegal. */
function keyOf(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal move at ply ${result.error.ply}: ${result.error.san}`);
  return result.value;
}

describe('buildEcoGraph', () => {
  it('merges two move orders that reach the same position into one node', () => {
    const a = line('Line A', '1. d4 Nf6 2. c4 e6', 2);
    const b = line('Line B', '1. c4 e6 2. d4 Nf6 3. Nc3', 3);
    const result = buildEcoGraph([a, b]);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const graph = result.value;

    expect(graph.nodes.size).toBe(9); // start + 3 + 3 + 1 shared + 1
    const shared = graph.nodes.get(transposed)!;
    expect(shared.parents).toHaveLength(2);
    expect(shared.ply).toBe(4);
    expect(shared.opening?.name).toBe('Line A');
  });

  it('reports an illegal move with its file, line, ply and SAN instead of throwing', () => {
    expect(buildEcoGraph([line('Line C', '1. e4 e5 2. Ke3', 2, 't.tsv')])).toEqual({
      ok: false,
      error: { kind: 'illegal-move', file: 't.tsv', line: 2, ply: 3, san: 'Ke3' },
    });
  });

  it('rejects two lines that end on the same position', () => {
    const a = line('Line A', '1. d4 Nf6 2. c4 e6', 2);
    const b = line('Line B', '1. c4 e6 2. d4 Nf6', 3);
    expect(buildEcoGraph([a, b])).toEqual({
      ok: false,
      error: { kind: 'duplicate-end', key: transposed, lines: [a, b] },
    });
  });
});

describe('buildEcoGraph uci', () => {
  it('writes castling as the king two-square move, like the bundle', () => {
    const result = buildEcoGraph([line('Line D', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 O-O')]);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const white = result.value.nodes.get(keyOf(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']))!;
    expect(white.edges.map((e) => e.uci)).toEqual(['e1g1']);
    const black = result.value.nodes.get(keyOf(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3']))!;
    expect(black.edges.map((e) => e.uci)).toEqual(['e8g8']);
  });
});

describe('buildEcoGraph ply', () => {
  it('is the shortest distance from the start even when the shorter line comes later', () => {
    // The first line returns to the start position before 3. e4, so it reaches e4 at ply 5.
    const long = line('Line D', '1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5', 2);
    const short = line('Line E', '1. e4', 3);
    const result = buildEcoGraph([long, short]);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.value.nodes.get(keyOf(['e4']))?.ply).toBe(1);
    expect(result.value.nodes.get(keyOf(['e4', 'e5']))?.ply).toBe(2);
  });
});

describe('ecoNameAt', () => {
  it('gives the name of the line ending exactly at a position; an empty name counts as none', () => {
    const result = buildEcoGraph([line('', '1. e4', 2), line('Line A', '1. e4 e5', 3), line('Line B', '1. e4 e5 2. Nf3 Nc6', 4)]);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const nameAt = ecoNameAt(result.value);
    expect(nameAt(keyOf([]))).toBeUndefined();
    expect(nameAt(keyOf(['e4']))).toBeUndefined();
    expect(nameAt(keyOf(['e4', 'e5']))).toBe('Line A');
    expect(nameAt(keyOf(['e4', 'e5', 'Nf3']))).toBeUndefined(); // on a line, not at its end
    expect(nameAt(keyOf(['e4', 'e5', 'Nf3', 'Nc6']))).toBe('Line B');
    expect(nameAt(keyOf(['d4']))).toBeUndefined(); // not in the graph
  });
});

describe('ECO graph from the vendored data', () => {
  const lines = loadVendoredEco();
  let graph: EcoGraph;

  beforeAll(() => {
    const result = buildEcoGraph(lines);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    graph = result.value;
  });

  it('has the start position as its root, at ply 0', () => {
    expect(graph.root).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
    expect(graph.nodes.get(graph.root)?.ply).toBe(0);
  });

  it('resolves every line to a position key whose node carries that line', () => {
    for (const ecoLine of lines) {
      expect(graph.nodes.get(keyOf(ecoLine.sans))?.opening).toBe(ecoLine);
    }
  });

  it('has 3,865 named positions', () => {
    expect([...graph.nodes.values()].filter((n) => n.opening).length).toBe(3865);
  });

  it('merges transpositions: some positions are reached by more than one move order', () => {
    const totalPlies = lines.reduce((sum, l) => sum + l.sans.length, 0);
    const merged = [...graph.nodes.values()].filter((n) => n.parents.length >= 2);
    expect(merged.length).toBeGreaterThan(0);
    expect(graph.nodes.size).toBeLessThan(1 + totalPlies);
  });

  it('pins the number of merged positions and one checked example', () => {
    // a.tsv line 5 starts 1. e3 e5 2. c4 and a.tsv line 397 starts 1. c4 e5 2. e3:
    // both reach this position after 3 plies, so it is one node with two parents.
    const example = graph.nodes.get(keyOf(['e3', 'e5', 'c4']))!;
    expect(example.key).toBe('rnbqkbnr/pppp1ppp/8/4p3/2P5/4P3/PP1P1PPP/RNBQKBNR b KQkq -');
    expect(keyOf(['c4', 'e5', 'e3'])).toBe(example.key);
    expect(example.parents).toHaveLength(2);

    // Golden values for the data pinned in data/eco/SOURCE.md; update them with the data.
    expect(graph.nodes.size).toBe(7983);
    expect([...graph.nodes.values()].filter((n) => n.parents.length >= 2)).toHaveLength(198);
  });
});
