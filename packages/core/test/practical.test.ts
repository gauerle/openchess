import { describe, expect, it } from 'vitest';
import { keyAfterMoves, practicalMove, type PositionKey } from '../src/index';
import { loadBundleData } from './bundle-data';
import { fixtureData } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const start = key([]);
const afterE4 = key(['e4']);

// Win percent for Black after 1.e4: c5 (cp 30) 47.24, e5 (cp 25) 47.70, Nc6 (cp 120) 39.12.
const withEvals = fixtureData([
  { line: [], san: 'e4', games: 1800 },
  { line: ['e4'], san: 'c5', games: 500, cp: 30 },
  { line: ['e4'], san: 'e5', games: 400, cp: 25 },
  { line: ['e4'], san: 'Nc6', games: 900, cp: 120 },
]);

describe('practicalMove', () => {
  it('chooses the most played move within 4% win probability of the best', () => {
    expect(practicalMove(withEvals, afterE4)).toMatchObject({
      uci: 'c7c5',
      san: 'c5',
      games: 500,
      share: 500 / 1800,
      evaluation: { cp: 30, depth: 30 },
      rule: 'practical',
    });
  });

  it('skips a more played move that is more than 4% below the best', () => {
    const chosen = practicalMove(withEvals, afterE4);
    expect(chosen?.san).not.toBe('Nc6');
    expect(withEvals.positions.get(afterE4)!.moves[0]!.san).toBe('Nc6');
  });

  it('chooses the most played move when no move has an evaluation', () => {
    const data = fixtureData([
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'e5', games: 400 },
      { line: ['e4'], san: 'Nc6', games: 900 },
    ]);
    const chosen = practicalMove(data, afterE4);
    expect(chosen).toMatchObject({ san: 'Nc6', games: 900, share: 900 / 1800, rule: 'popular-no-eval' });
    expect(chosen?.evaluation).toBeUndefined();
  });

  it('ignores moves without an evaluation when some moves have one', () => {
    const data = fixtureData([
      { line: ['e4'], san: 'c5', games: 500, cp: 30 },
      { line: ['e4'], san: 'Nc6', games: 900 },
    ]);
    expect(practicalMove(data, afterE4)).toMatchObject({ san: 'c5', rule: 'practical', share: 500 / 1400 });
  });

  it('breaks a tie in games with the smaller uci', () => {
    const data = fixtureData([
      { line: ['e4'], san: 'e5', games: 500, cp: 25 },
      { line: ['e4'], san: 'c5', games: 500, cp: 30 },
    ]);
    expect(practicalMove(data, afterE4)).toMatchObject({ uci: 'c7c5', rule: 'practical' });

    const noEvals = fixtureData([
      { line: ['e4'], san: 'e5', games: 500 },
      { line: ['e4'], san: 'c5', games: 500 },
    ]);
    expect(practicalMove(noEvals, afterE4)).toMatchObject({ uci: 'c7c5', rule: 'popular-no-eval' });
  });

  it('measures win probability for the side to move', () => {
    // After 1.e4 e5, White to move: cp 30 is 52.76 for White, cp -100 is 40.89.
    const data = fixtureData([
      { line: ['e4', 'e5'], san: 'Nf3', games: 300, cp: 30 },
      { line: ['e4', 'e5'], san: 'Qh5', games: 700, cp: -100 },
    ]);
    expect(practicalMove(data, key(['e4', 'e5']))).toMatchObject({ san: 'Nf3', rule: 'practical' });
  });

  it('counts a checkmating move with no stored evaluation as a win for the mover', () => {
    const line = ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6'];
    const data = fixtureData([
      { line, san: 'Qxf7#', games: 120 },
      { line, san: 'Bxf7+', games: 40, cp: 1000 },
      { line, san: 'Nf3', games: 300, cp: 0 },
    ]);
    expect(practicalMove(data, key(line))).toMatchObject({
      san: 'Qxf7#',
      games: 120,
      share: 120 / 460,
      evaluation: { mate: 1, depth: 0 },
      rule: 'practical',
    });
  });

  it('returns undefined for a position not in the data', () => {
    expect(practicalMove(withEvals, key(['d4']))).toBeUndefined();
  });

  it('returns undefined for a position with no moves', () => {
    const data = fixtureData([{ line: [], san: 'e4', games: 10 }]);
    expect(data.positions.has(afterE4)).toBe(true);
    expect(practicalMove(data, afterE4)).toBeUndefined();
  });

  it('chooses a move from the committed bundle at the start position', () => {
    const data = loadBundleData();
    const position = data.positions.get(start)!;
    const chosen = practicalMove(data, start);
    expect(chosen?.rule).toBe('practical');
    expect(position.moves.map((m) => m.san)).toContain(chosen!.san);
    expect(chosen!.share).toBeGreaterThan(0);
    expect(chosen!.share).toBeLessThanOrEqual(1);
  });
});
