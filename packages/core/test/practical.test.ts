import { describe, expect, it } from 'vitest';
import {
  keyAfterMoves,
  practicalMove,
  type MoveStat,
  type OpeningData,
  type PositionKey,
  type PositionStat,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { fixtureData } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const start = key([]);
const afterE4 = key(['e4']);

// Win percent for Black after 1.e4: c5 (cp 30) 47.24, e5 (cp 25) 47.70, Nc6 (cp 120) 39.13.
// 1.e4 has 2,500 games, so the position after it counts 2,500 games while its moves sum to 1,800.
const withEvals = fixtureData([
  { line: [], san: 'e4', games: 2500 },
  { line: ['e4'], san: 'c5', games: 500, cp: 30 },
  { line: ['e4'], san: 'e5', games: 400, cp: 25 },
  { line: ['e4'], san: 'Nc6', games: 900, cp: 120 },
]);

describe('practicalMove', () => {
  it('chooses the most played move within 4% win probability of the best', () => {
    expect(withEvals.positions.get(afterE4)!.games).toBe(2500);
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
      { line: [], san: 'e4', games: 2500 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'e5', games: 400 },
      { line: ['e4'], san: 'Nc6', games: 900 },
    ]);
    const chosen = practicalMove(data, afterE4);
    expect(chosen).toMatchObject({ san: 'Nc6', games: 900, share: 900 / 1800, rule: 'popular-no-eval' });
    expect(chosen?.evaluation).toBeUndefined();
  });

  it('keeps a move 3.20 below the best and drops one 4.11 below', () => {
    // Win percent for Black after 1.e4: e5 (cp 25) 47.70, c5 (cp 30) 47.24, d6 (cp 60) 44.50, g6 (cp 70) 43.59.
    // A margin of 3 would choose c5, a margin of 5 would choose g6.
    const data = fixtureData([
      { line: ['e4'], san: 'e5', games: 400, cp: 25 },
      { line: ['e4'], san: 'c5', games: 500, cp: 30 },
      { line: ['e4'], san: 'd6', games: 700, cp: 60 },
      { line: ['e4'], san: 'g6', games: 1000, cp: 70 },
    ]);
    expect(practicalMove(data, afterE4)).toMatchObject({ san: 'd6', games: 700, share: 700 / 2600, rule: 'practical' });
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
      { line: line.slice(0, -1), san: 'Nf6', games: 1000 },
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

  it('breaks a tie in games with the smaller uci whatever the order of the stored moves', () => {
    const afterE5 = key(['e4', 'e5']);
    const afterC5 = key(['e4', 'c5']);
    const move = (uci: string, san: string, to: PositionKey): MoveStat => ({
      uci, san, to, games: 500, white: 0, draws: 0, black: 0,
    });
    const handBuilt = (withEvaluations: boolean): OpeningData => {
      const target = (k: PositionKey, cp: number): PositionStat =>
        withEvaluations ? { key: k, games: 500, evaluation: { cp, depth: 30 }, moves: [] } : { key: k, games: 500, moves: [] };
      return {
        meta: {},
        positions: new Map<PositionKey, PositionStat>([
          // Stored larger uci first, unlike openingDataFromRows.
          [afterE4, { key: afterE4, games: 1000, moves: [move('e7e5', 'e5', afterE5), move('c7c5', 'c5', afterC5)] }],
          [afterE5, target(afterE5, 25)],
          [afterC5, target(afterC5, 30)],
        ]),
      };
    };
    expect(practicalMove(handBuilt(true), afterE4)).toMatchObject({ uci: 'c7c5', rule: 'practical' });
    expect(practicalMove(handBuilt(false), afterE4)).toMatchObject({ uci: 'c7c5', rule: 'popular-no-eval' });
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
    const moveGames = position.moves.reduce((sum, m) => sum + m.games, 0);
    expect(moveGames).toBeLessThan(position.games);
    expect(chosen!.share).toBe(chosen!.games / moveGames);
    expect(chosen!.share).toBeGreaterThan(0);
    expect(chosen!.share).toBeLessThanOrEqual(1);
  });
});
