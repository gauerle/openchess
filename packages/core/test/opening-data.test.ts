import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import {
  keyAfterMoves,
  openingDataFromRows,
  positionKey,
  sideToMove,
  terminalEvaluation,
  winPercent,
  type MoveRow,
  type PositionKey,
  type PositionRow,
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
const afterD4 = key(['d4']);

describe('winPercent', () => {
  it('follows the Lichess formula', () => {
    expect(winPercent({ cp: 0, depth: 1 }, 'white')).toBeCloseTo(50, 2);
    expect(winPercent({ cp: 100, depth: 1 }, 'white')).toBeCloseTo(59.1, 1);
    expect(winPercent({ cp: 100, depth: 1 }, 'black')).toBeCloseTo(40.9, 1);
    expect(winPercent({ cp: 2000, depth: 1 }, 'white')).toBeCloseTo(97.54, 2); // clamped to 1000
    expect(winPercent({ mate: 3, depth: 1 }, 'white')).toBe(100);
    expect(winPercent({ mate: -2, depth: 1 }, 'white')).toBe(0);
  });

  it('clamps large negative centipawns and mirrors mate for Black', () => {
    expect(winPercent({ cp: -5000, depth: 1 }, 'white')).toBeCloseTo(100 - 97.54, 2);
    expect(winPercent({ mate: 3, depth: 1 }, 'black')).toBe(0);
    expect(winPercent({ mate: -2, depth: 1 }, 'black')).toBe(100);
  });
});

describe('sideToMove', () => {
  it('reads the side to move from the key', () => {
    expect(sideToMove(start)).toBe('white');
    expect(sideToMove(afterE4)).toBe('black');
  });
});

describe('terminalEvaluation', () => {
  it('gives mate for Black when White is checkmated', () => {
    expect(terminalEvaluation(key(['f3', 'e5', 'g4', 'Qh4#']))).toEqual({ mate: -1, depth: 0 });
  });

  it('gives mate for White when Black is checkmated', () => {
    const mated = key(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']);
    expect(terminalEvaluation(mated)).toEqual({ mate: 1, depth: 0 });
  });

  it('gives cp 0 for stalemate', () => {
    expect(terminalEvaluation('7k/5Q2/6K1/8/8/8/8/8 b - -' as PositionKey)).toEqual({ cp: 0, depth: 0 });
  });

  it('gives nothing for a position where the game goes on', () => {
    expect(terminalEvaluation(start)).toBeUndefined();
    expect(terminalEvaluation(key(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5']))).toBeUndefined();
  });
});

describe('openingDataFromRows', () => {
  it('turns rows into positions with sorted moves; missing depth means no evaluation', () => {
    const positions: PositionRow[] = [
      [start, 40, 20, null, 30],
      [afterD4, 10, null, null, null],
      [afterE4, 30, null, -4, 25],
    ];
    const moves: MoveRow[] = [
      [start, 'd2d4', 'd4', afterD4, 10, 4, 1, 5],
      [start, 'e2e4', 'e4', afterE4, 30, 15, 2, 13],
    ];
    const data = openingDataFromRows([['month', '2025-09']], positions, moves);

    expect(data.meta).toEqual({ month: '2025-09' });
    expect(data.positions.size).toBe(3);
    const root = data.positions.get(start)!;
    expect(root.games).toBe(40);
    expect(root.evaluation).toEqual({ cp: 20, depth: 30 });
    expect(root.moves.map((m) => m.games)).toEqual([30, 10]);
    expect(root.moves[0]).toEqual({ uci: 'e2e4', san: 'e4', to: afterE4, games: 30, white: 15, draws: 2, black: 13 });
    expect(data.positions.get(afterD4)!.evaluation).toBeUndefined();
    expect(data.positions.get(afterD4)!.moves).toEqual([]);
    expect(data.positions.get(afterE4)!.evaluation).toEqual({ mate: -4, depth: 25 });
  });

  it('orders moves with equal games by uci', () => {
    const positions: PositionRow[] = [
      [start, 20, null, null, null],
      [afterD4, 10, null, null, null],
      [afterE4, 10, null, null, null],
    ];
    const moves: MoveRow[] = [
      [start, 'e2e4', 'e4', afterE4, 10, 0, 0, 0],
      [start, 'd2d4', 'd4', afterD4, 10, 0, 0, 0],
    ];
    const data = openingDataFromRows([], positions, moves);
    expect(data.positions.get(start)!.moves.map((m) => m.uci)).toEqual(['d2d4', 'e2e4']);
  });

  it('keeps a cp 0 evaluation', () => {
    const data = openingDataFromRows([], [[start, 5, 0, null, 30]], []);
    expect(data.positions.get(start)!.evaluation).toEqual({ cp: 0, depth: 30 });
  });

  it('replaces a stored mate 0 with the terminal evaluation of the position', () => {
    const mated = key(['f3', 'e5', 'g4', 'Qh4#']);
    const data = openingDataFromRows([], [[mated, 5, null, 0, 20]], []);
    expect(data.positions.get(mated)!.evaluation).toEqual({ mate: -1, depth: 0 });
  });

  it('refuses a move from a position that has no row', () => {
    const moves: MoveRow[] = [[start, 'e2e4', 'e4', afterE4, 1, 1, 0, 0]];
    expect(() => openingDataFromRows([], [[afterE4, 1, null, null, null]], moves)).toThrow(/no position row/);
  });
});

describe('fixtureData', () => {
  it('computes keys, standard castling uci and evaluations from SAN lines', () => {
    const italian = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
    const data = fixtureData([
      { line: [], san: 'e4', games: 30 },
      { line: [], san: 'd4', games: 10 },
      { line: ['e4'], san: 'e5', games: 20, cp: 35 },
      { line: italian, san: 'O-O', games: 5, mate: 7 },
    ]);
    const root = data.positions.get(start)!;
    expect(root.moves.map((m) => [m.san, m.uci, m.to])).toEqual([
      ['e4', 'e2e4', afterE4],
      ['d4', 'd2d4', afterD4],
    ]);
    expect(root.games).toBe(40);
    expect(data.positions.get(afterE4)!.games).toBe(30);
    expect(data.positions.get(key(['e4', 'e5']))!.evaluation).toEqual({ cp: 35, depth: 30 });
    const castle = data.positions.get(key(italian))!.moves[0]!;
    expect(castle).toMatchObject({ uci: 'e1g1', san: 'O-O', to: key([...italian, 'O-O']) });
    expect(data.positions.get(castle.to)!.evaluation).toEqual({ mate: 7, depth: 30 });
  });

  it('keeps a cp 0 evaluation', () => {
    const data = fixtureData([{ line: [], san: 'e4', games: 3, cp: 0 }]);
    expect(data.positions.get(afterE4)!.evaluation).toEqual({ cp: 0, depth: 30 });
  });

  it('throws on an illegal move', () => {
    expect(() => fixtureData([{ line: ['e4'], san: 'e4', games: 1 }])).toThrow(/illegal/);
  });
});

describe('the committed bundle', () => {
  it('loads whole', () => {
    const data = loadBundleData();
    expect(data.positions.size).toBe(72332);
    expect([...data.positions.values()].reduce((n, p) => n + p.moves.length, 0)).toBe(110074);
    const root = data.positions.get(positionKey(Chess.default()))!;
    expect(root.games).toBe(1271577);
    expect(root.moves[0]).toMatchObject({ san: 'e4', games: 654408 });
    expect(data.meta.schema_version).toBe('1');
  });
});
