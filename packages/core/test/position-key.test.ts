import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { normaliseKey, positionKey } from '../src/index';
import { keyFixtures } from './fixtures';

describe('positionKey', () => {
  it('gives the start position as a 4-field FEN without move counters', () => {
    expect(positionKey(Chess.default())).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
  });
});

describe('normaliseKey', () => {
  it.each(keyFixtures)('golden case: $case', ({ fen, key }) => {
    expect(normaliseKey(fen)).toEqual({ ok: true, value: key });
  });
});

describe('normaliseKey input forms', () => {
  it.each(keyFixtures)('accepts its own 4-field key: $case', ({ key }) => {
    expect(normaliseKey(key)).toEqual({ ok: true, value: key });
  });

  it.each(keyFixtures)('ignores surrounding and repeated whitespace: $case', ({ fen, key }) => {
    const messy = '  ' + fen.replace(/ /g, '  ') + '\n';
    expect(normaliseKey(messy)).toEqual({ ok: true, value: key });
  });
});

describe('normaliseKey rejects invalid input without throwing', () => {
  it.each([
    ['empty string', ''],
    ['not a FEN', 'not a fen'],
    ['two white kings', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNK w - -'],
    ['side not to move is in check', '4k2R/8/8/8/8/8/8/4K3 w - -'],
    ['crazyhouse pockets', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[Qq] w KQkq - 0 1'],
    ['three-check counters', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 3+3 0 1'],
  ])('%s', (_label, input) => {
    const result = normaliseKey(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.input).toBe(input);
      expect(result.error.reason).not.toBe('');
    }
  });
});
