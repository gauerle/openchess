import { buildEcoGraph, parseEcoTsv } from '@opening-trainer/core';
import { describe, expect, it } from 'vitest';
import { lineFrames, walkLine } from './line';

const tsv = 'eco\tname\tpgn\nC50\tTest Line\t1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O\n';
const parsed = parseEcoTsv(tsv, 'test.tsv');
if (!parsed.ok) throw new Error('fixture does not parse');
const graph = buildEcoGraph(parsed.value);
if (!graph.ok) throw new Error('fixture does not build');
const [line] = parsed.value;

describe('lineFrames', () => {
  it('gives the start position and one frame per move', () => {
    const frames = lineFrames(graph.value, line!.sans);
    expect(frames).toHaveLength(8);
    expect(frames[0]).toEqual({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' });
  });

  it('marks the squares of the move that led to each frame', () => {
    const frames = lineFrames(graph.value, line!.sans);
    expect(frames[1]?.lastMove).toEqual(['e2', 'e4']);
    expect(frames[3]?.fen.startsWith('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/')).toBe(true);
  });

  it('marks castling as the king move', () => {
    expect(lineFrames(graph.value, line!.sans)[7]?.lastMove).toEqual(['e1', 'g1']);
  });
});

describe('walkLine', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

  it('replays UCI moves from the start, with their SAN and the key after each', () => {
    const walked = walkLine(['e2e4', 'c7c5', 'e1g1']);
    expect(walked.moves).toEqual([
      { uci: 'e2e4', san: 'e4' },
      { uci: 'c7c5', san: 'c5' },
    ]);
    expect(walked.keys).toHaveLength(3);
    expect(walked.keys[0]).toBe(START);
    expect(walked.keys[2]?.startsWith('rnbqkbnr/pp1ppppp/8/2p5/4P3/8/')).toBe(true);
  });

  it('gives only the start for no moves', () => {
    expect(walkLine([])).toEqual({ moves: [], keys: [START] });
  });
});
