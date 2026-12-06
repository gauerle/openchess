import { buildEcoGraph, parseEcoTsv } from '@opening-trainer/core';
import { describe, expect, it } from 'vitest';
import { lineFrames } from './line';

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
