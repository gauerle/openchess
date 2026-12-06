import { describe, expect, it } from 'vitest';
import {
  aboutOneIn,
  bandLabel,
  endedLabel,
  formatEval,
  gameDataLine,
  gamesText,
  keyAfterMoves,
  lineEndText,
  nameLabel,
  reasonText,
  type MoveReason,
  type Pick,
  type PositionKey,
  percent,
} from '../src/index';
import { BAND_META, fixtureData } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const meta = Object.fromEntries(BAND_META);

describe('aboutOneIn', () => {
  it('says every game at reach 1', () => {
    expect(aboutOneIn(1)).toBe('every game');
  });

  it('rounds 1 / reach below 20', () => {
    expect(aboutOneIn(0.25)).toBe('about 1 in 4 games');
    expect(aboutOneIn(0.15)).toBe('about 1 in 7 games');
    expect(aboutOneIn(0.06)).toBe('about 1 in 17 games');
  });

  it('keeps two significant digits from 20 up', () => {
    expect(aboutOneIn(0.0137)).toBe('about 1 in 73 games');
    expect(aboutOneIn(0.00313)).toBe('about 1 in 320 games');
    expect(aboutOneIn(0.0004)).toBe('about 1 in 2500 games');
  });

  it('does not say 1 in 1 for a reach just below 1', () => {
    expect(aboutOneIn(0.8)).toBe('almost every game');
  });

  it('rejects a reach that is not above 0', () => {
    expect(() => aboutOneIn(0)).toThrow(RangeError);
    expect(() => aboutOneIn(-0.1)).toThrow(RangeError);
    expect(() => aboutOneIn(Number.NaN)).toThrow(RangeError);
  });
});

describe('formatEval', () => {
  it('shows centipawns as pawns with one decimal, from White', () => {
    expect(formatEval({ cp: 23, depth: 1 })).toBe('+0.2');
    expect(formatEval({ cp: -150, depth: 1 })).toBe('−1.5');
  });

  it('shows a level score without a sign', () => {
    expect(formatEval({ cp: 0, depth: 1 })).toBe('0.0');
    expect(formatEval({ cp: -4, depth: 1 })).toBe('0.0');
  });

  it('rounds halves away from zero on both sides', () => {
    expect(formatEval({ cp: 25, depth: 1 })).toBe('+0.3');
    expect(formatEval({ cp: -25, depth: 1 })).toBe('−0.3');
  });

  it('shows mate in N with its sign', () => {
    expect(formatEval({ mate: 3, depth: 1 })).toBe('#3');
    expect(formatEval({ mate: -2, depth: 1 })).toBe('#-2');
  });
});

describe('bandLabel', () => {
  it('reads the bundle band [low, high) as low–(high − 1), after the time control', () => {
    expect(bandLabel(meta)).toBe('rapid, 800–999');
    expect(bandLabel({ rating_band: '1600-1800', time_control: 'blitz' })).toBe('blitz, 1600–1799');
  });

  it('keeps what the meta has when a part is missing', () => {
    expect(bandLabel({ time_control: 'rapid' })).toBe('rapid');
    expect(bandLabel({ rating_band: '800-1000' })).toBe('800–999');
    expect(bandLabel({ rating_band: 'all', time_control: 'rapid' })).toBe('rapid, all');
  });

  it('says your level when the meta has neither', () => {
    expect(bandLabel({})).toBe('your level');
  });
});

describe('percent', () => {
  it('reads a share as a whole percentage, and a share above 0 that rounds to 0 as under 1%', () => {
    expect(percent(0.61)).toBe('61%');
    expect(percent(0.005)).toBe('1%');
    expect(percent(0.004)).toBe('under 1%');
    expect(percent(0)).toBe('0%');
    expect(percent(1)).toBe('100%');
  });
});

describe('nameLabel', () => {
  it('shows the fixed label for the unnamed start position', () => {
    expect(nameLabel('')).toBe('Starting position');
    expect(nameLabel('Sicilian Defense')).toBe('Sicilian Defense');
  });
});

describe('reasonText', () => {
  const c5: MoveReason = {
    uci: 'c7c5',
    san: 'c5',
    games: 500,
    share: 0.28,
    evaluation: { cp: 30, depth: 30 },
    rule: 'practical',
  };
  const picks: Pick[] = [
    { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
    { id: 2, side: 'white', eco: 'C50', name: 'Italian Game', sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  ];

  it('practical: share at the band and the engine score, from game data', () => {
    expect(reasonText(c5, meta, picks, 50)).toBe('Played in 28% of games at rapid, 800–999, engine +0.3 (from game data)');
  });

  it('popular-no-eval: share only', () => {
    const { evaluation: _, ...noEval } = c5;
    expect(reasonText({ ...noEval, rule: 'popular-no-eval' }, meta, picks, 50)).toBe(
      'Played in 28% of games at rapid, 800–999 (from game data)',
    );
  });

  it('introduced: the same numbers as practical, without the engine part when there is no evaluation', () => {
    expect(reasonText({ ...c5, rule: 'introduced' }, meta, picks, 50)).toBe(
      'Played in 28% of games at rapid, 800–999, engine +0.3 (from game data)',
    );
    const { evaluation: _, ...noEval } = c5;
    expect(reasonText({ ...noEval, rule: 'introduced' }, meta, picks, 50)).toBe(
      'Played in 28% of games at rapid, 800–999 (from game data)',
    );
  });

  it('a move with no games in the band says so', () => {
    expect(reasonText({ ...c5, games: 0, share: 0, rule: 'introduced' }, meta, picks, 50)).toBe(
      'No games with this move at rapid, 800–999, engine +0.3 (from game data)',
    );
  });

  it('a share that rounds to 0% reads as under 1%', () => {
    expect(reasonText({ ...c5, games: 3, share: 0.004 }, meta, picks, 50)).toBe(
      'Played in under 1% of games at rapid, 800–999, engine +0.3 (from game data)',
    );
  });

  it('a share from fewer than minGames games says "few games" with their count instead (DIRECTIVES 1.16 §4.4)', () => {
    // 12 of 40 games from the position.
    const few: MoveReason = { ...c5, games: 12, share: 0.3 };
    expect(reasonText(few, meta, picks, 50)).toBe('Played at rapid, 800–999, few games (40), engine +0.3 (from game data)');
    expect(reasonText({ ...few, rule: 'introduced' }, meta, picks, 50)).toBe(
      'Played at rapid, 800–999, few games (40), engine +0.3 (from game data)',
    );
    const { evaluation: _, ...noEval } = few;
    expect(reasonText({ ...noEval, rule: 'popular-no-eval' }, meta, picks, 50)).toBe(
      'Played at rapid, 800–999, few games (40) (from game data)',
    );
    // At minGames and above, unchanged: no count.
    expect(reasonText({ ...c5, games: 15, share: 0.3 }, meta, picks, 50)).toBe(
      'Played in 30% of games at rapid, 800–999, engine +0.3 (from game data)',
    );
    expect(reasonText(few, meta, picks, 40)).toBe('Played in 30% of games at rapid, 800–999, engine +0.3 (from game data)');
  });

  it('pick: names the pick by reason.pickId', () => {
    expect(reasonText({ ...c5, rule: 'pick', pickId: 2 }, meta, picks, 50)).toBe('From the line you picked: Italian Game');
  });

  it('pick: without the pick at hand, no name', () => {
    expect(reasonText({ ...c5, rule: 'pick', pickId: 9 }, meta, picks, 50)).toBe('From the line you picked');
    expect(reasonText({ ...c5, rule: 'pick', pickId: 1 }, meta, [], 50)).toBe('From the line you picked');
  });

  it('edited: your choice', () => {
    expect(reasonText({ ...c5, rule: 'edited' }, meta, picks, 50)).toBe('Your choice');
  });
});

describe('gameDataLine', () => {
  // 1.e4 has 1,250 games, so the position after it counts 1,250 games while its replies sum to
  // 1,000: c5 280, e5 270, e6 250, c6 200. Shares are over the replies' sum.
  const d = fixtureData(
    [
      { line: [], san: 'e4', games: 1250 },
      { line: [], san: 'd4', games: 600 },
      { line: ['e4'], san: 'c5', games: 280 },
      { line: ['e4'], san: 'e5', games: 270 },
      { line: ['e4'], san: 'e6', games: 250 },
      { line: ['e4'], san: 'c6', games: 200 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 280 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 100 },
      { line: ['e4', 'c5', 'Nf3'], san: 'Nc6', games: 180 },
    ],
    BAND_META,
  );
  const afterE4 = key(['e4']);

  it('names the most played move with its share and the games it rests on, Black to move', () => {
    expect(gameDataLine(d, afterE4, 1, 50)).toBe('Next move at your level: 1…c5 in 28% of 1,000 games (from game data)');
    expect(gameDataLine(d, key(['e4', 'c5', 'Nf3']), 3, 50)).toBe(
      'Next move at your level: 2…Nc6 in 64% of 280 games (from game data)',
    );
  });

  it('numbers a White move with a dot', () => {
    expect(gameDataLine(d, key([]), 0, 50)).toBe('Next move at your level: 1.e4 in 68% of 1,850 games (from game data)');
    expect(gameDataLine(d, key(['e4', 'c5']), 2, 50)).toBe('Next move at your level: 2.Nf3 in 100% of 280 games (from game data)');
  });

  it('states no percentage from fewer than minGames games, only that there are few, with their count (DIRECTIVES 1.16 §4.4)', () => {
    expect(gameDataLine(d, key(['e4', 'c5', 'Nf3']), 3, 281)).toBe('Next move at your level: 2…Nc6, few games (280) (from game data)');
    // Exactly minGames is enough.
    expect(gameDataLine(d, key(['e4', 'c5', 'Nf3']), 3, 280)).toBe(
      'Next move at your level: 2…Nc6 in 64% of 280 games (from game data)',
    );
    const one = fixtureData([{ line: [], san: 'e4', games: 1 }], BAND_META);
    expect(gameDataLine(one, key([]), 0, 50)).toBe('Next move at your level: 1.e4, few games (1) (from game data)');
  });

  it('has nothing to say where the data has no move', () => {
    expect(gameDataLine(d, key(['e4', 'e5']), 2, 50)).toBeUndefined();
    expect(gameDataLine(d, key(['a4']), 1, 50)).toBeUndefined();
  });
});

describe('gamesText', () => {
  it('counts games with thousands separated by commas', () => {
    expect(gamesText(1)).toBe('1 game');
    expect(gamesText(0)).toBe('0 games');
    expect(gamesText(999)).toBe('999 games');
    expect(gamesText(1000)).toBe('1,000 games');
    expect(gamesText(4823411)).toBe('4,823,411 games');
  });
});

describe('lineEndText', () => {
  it('states the advantage stop with the expected score and the games, from game data', () => {
    expect(lineEndText({ stop: 'advantage', expected: 0.7123, points: 450, games: 600 })).toBe(
      'Line ends: advantage, about 71% at your level, 450 of 600 games (from game data)',
    );
    expect(lineEndText({ stop: 'advantage', expected: 0.655, points: 120.5, games: 200 })).toBe(
      'Line ends: advantage, about 66% at your level, 120.5 of 200 games (from game data)',
    );
  });

  it('leaves the games out when there are none, and the numbers when there is no estimate', () => {
    expect(lineEndText({ stop: 'advantage', expected: 0.61, points: 0, games: 0 })).toBe(
      'Line ends: advantage, about 61% at your level (from game data)',
    );
    expect(lineEndText({ stop: 'advantage', points: 0, games: 0 })).toBe('Line ends: advantage');
  });

  it('names checkmate, the repertoire depth and the coverage goal', () => {
    expect(lineEndText({ stop: 'checkmate' })).toBe('Line ends: checkmate');
    expect(lineEndText({ stop: 'depth', depth: 12 })).toBe('Line ends: repertoire depth, 12 of your moves');
    expect(lineEndText({ stop: 'goal' })).toBe('Line ends: no reply above your goal (from game data)');
  });
});

describe('endedLabel', () => {
  it('names a finished position by the rules', () => {
    expect(endedLabel({ mate: 1, depth: 0 })).toBe('(checkmate)');
    expect(endedLabel({ mate: -1, depth: 0 })).toBe('(checkmate)');
    expect(endedLabel({ cp: 0, depth: 0 })).toBe('(stalemate)');
  });
});
