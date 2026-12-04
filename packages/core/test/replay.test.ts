import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { keyAfterMoves, positionKey, replaySan } from '../src/index';

const transposed = 'rnbqkb1r/pppp1ppp/4pn2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq -';

describe('keyAfterMoves', () => {
  it('gives the same key for two move orders that transpose', () => {
    expect(keyAfterMoves(['d4', 'Nf6', 'c4', 'e6'])).toEqual({ ok: true, value: transposed });
    expect(keyAfterMoves(['c4', 'e6', 'd4', 'Nf6'])).toEqual({ ok: true, value: transposed });
  });

  it('reports an illegal move with its ply and SAN instead of throwing', () => {
    expect(keyAfterMoves(['e4', 'e5', 'Ke3'])).toEqual({
      ok: false,
      error: { ply: 3, san: 'Ke3', reason: expect.any(String) },
    });
  });

  it('replays moves written with check, mate or annotation suffixes', () => {
    expect(keyAfterMoves(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']).ok).toBe(true);
    expect(keyAfterMoves(['e4!?', 'e5', 'Bb5+'])).toEqual(keyAfterMoves(['e4', 'e5', 'Bb5']));
  });
});

describe('keyAfterMoves castling notation', () => {
  it('accepts castling written with zeros', () => {
    const short = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
    expect(keyAfterMoves([...short, '0-0'])).toEqual(keyAfterMoves([...short, 'O-O']));
    const long = ['d4', 'd5', 'Nc3', 'Nc6', 'Bf4', 'Bf5', 'Qd2', 'Qd7'];
    expect(keyAfterMoves([...long, '0-0-0+'])).toEqual(keyAfterMoves([...long, 'O-O-O']));
    expect(keyAfterMoves([...long, 'O-O-O']).ok).toBe(true);
  });
});

describe('replaySan', () => {
  it('leaves the starting position unchanged', () => {
    const start = Chess.default();
    const before = positionKey(start);
    const result = replaySan(['e4'], start);
    expect(result.ok).toBe(true);
    expect(positionKey(start)).toBe(before);
  });
});
