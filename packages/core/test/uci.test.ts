import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { normaliseUci, standardUci } from '../src/index';

function position(fen: string): Chess {
  return Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
}

const whiteToCastle = position('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
const blackToCastle = position('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
const promotion = position('8/P7/8/8/8/8/8/k6K w - - 0 1');

function uciOfSan(pos: Chess, san: string): string {
  const move = parseSan(pos, san);
  if (!move) throw new Error(`illegal ${san}`);
  return standardUci(pos, move);
}

describe('standardUci', () => {
  it('writes castling as the king two-square move for both sides', () => {
    expect(uciOfSan(whiteToCastle, 'O-O')).toBe('e1g1');
    expect(uciOfSan(whiteToCastle, 'O-O-O')).toBe('e1c1');
    expect(uciOfSan(blackToCastle, 'O-O')).toBe('e8g8');
    expect(uciOfSan(blackToCastle, 'O-O-O')).toBe('e8c8');
  });

  it('writes ordinary moves and promotions unchanged', () => {
    expect(uciOfSan(Chess.default(), 'e4')).toBe('e2e4');
    expect(uciOfSan(promotion, 'a8=Q')).toBe('a7a8q');
    expect(uciOfSan(promotion, 'a8=N')).toBe('a7a8n');
  });
});

describe('normaliseUci', () => {
  it('maps the king-takes-rook form to the standard form when castling is legal', () => {
    expect(normaliseUci(whiteToCastle, 'e1h1')).toBe('e1g1');
    expect(normaliseUci(whiteToCastle, 'e1a1')).toBe('e1c1');
    expect(normaliseUci(blackToCastle, 'e8h8')).toBe('e8g8');
  });

  it('keeps standard castling, ordinary moves and promotions', () => {
    expect(normaliseUci(whiteToCastle, 'e1g1')).toBe('e1g1');
    expect(normaliseUci(blackToCastle, 'e8c8')).toBe('e8c8');
    expect(normaliseUci(Chess.default(), 'e2e4')).toBe('e2e4');
    expect(normaliseUci(promotion, 'a7a8q')).toBe('a7a8q');
  });

  it('returns undefined for a move that is not legal or not UCI', () => {
    expect(normaliseUci(Chess.default(), 'e2e5')).toBeUndefined();
    expect(normaliseUci(Chess.default(), 'e1g1')).toBeUndefined();
    expect(normaliseUci(Chess.default(), 'e1h1')).toBeUndefined();
    expect(normaliseUci(Chess.default(), 'xyz')).toBeUndefined();
  });
});
