import { describe, expect, it } from 'vitest';
import {
  buildEcoGraph,
  buildRepertoire,
  droppedCards,
  keyAfterMoves,
  lineEnd,
  nextOpenBranch,
  positionView,
  practicalEstimate,
  PRACTICAL_800_999_RAPID,
  winPercent,
  type AcceptedEntry,
  type EcoGraph,
  type Pick,
  type PositionKey,
  type RepertoireSettings,
} from '../src/index';
import { BAND_META, fixtureData, type FixtureEntry } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

function pick(id: number, side: Pick['side'], eco: string, name: string, sans: string[]): Pick {
  return { id, side, eco, name, sans };
}

const start = key([]);
const none = new Map<PositionKey, AcceptedEntry>();
/** Depth 15 and an advantage stop above 100% (never), unless a test sets them. */
const settings = (coverage: number, stops: Partial<RepertoireSettings> = {}): RepertoireSettings => ({
  coverage,
  minGames: 50,
  depth: 15,
  advantageStop: 101,
  ...stops,
});

const kingsPawn = pick(1, 'white', 'B00', "King's Pawn Game", ['e4']);

/** No ECO lines: book first never applies. */
const noBook: EcoGraph = (() => {
  const empty = buildEcoGraph([]);
  if (!empty.ok) throw new Error(JSON.stringify(empty.error));
  return empty.value;
})();

// From the start: 1.d4 and 1.e4 with 1,000 games each (ties go by uci), 1.c4 with 500. After 1.e4
// the replies sum to 1,000 games: c5 600, e5 300, a6 100. 1.e4 is +30 cp, 1…c5 +300 cp.
const replies = fixtureData([
  { line: [], san: 'e4', games: 1000, cp: 30, white: 500, draws: 100, black: 400 },
  { line: [], san: 'd4', games: 1000 },
  { line: [], san: 'c4', games: 500 },
  { line: ['e4'], san: 'c5', games: 600, cp: 300 },
  { line: ['e4'], san: 'e5', games: 300 },
  { line: ['e4'], san: 'a6', games: 100 },
  { line: ['e4', 'c5'], san: 'Nf3', games: 600 },
  { line: ['e4', 'e5'], san: 'Nf3', games: 300 },
  { line: ['e4', 'a6'], san: 'd4', games: 100 },
]);

// Two White lines: 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3 (0.6) and 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 (0.4).
const twoLines: FixtureEntry[] = [
  { line: [], san: 'e4', games: 1000 },
  { line: ['e4'], san: 'e5', games: 600 },
  { line: ['e4'], san: 'c5', games: 400 },
  { line: ['e4', 'e5'], san: 'Nf3', games: 600 },
  { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
  { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 600 },
  { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 400 },
  { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 600 },
  { line: ['e4', 'c5', 'Nf3', 'd6'], san: 'd4', games: 400 },
  { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Bc5', games: 600 },
  { line: ['e4', 'c5', 'Nf3', 'd6', 'd4'], san: 'cxd4', games: 400 },
  { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], san: 'c3', games: 600 },
  { line: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4'], san: 'Nxd4', games: 400 },
];

/**
 * `twoLines` where the 600 games with 2.Nf3 after 1.e4 e5 score 450 points for White (400 wins,
 * 100 draws) and the position after 2…Nc6 is +300 cp.
 */
const advantageLines: FixtureEntry[] = twoLines.map((e) => {
  const at = e.line.join(' ');
  if (at === 'e4 e5' && e.san === 'Nf3') return { ...e, white: 400, draws: 100, black: 100 };
  if (at === 'e4 e5 Nf3' && e.san === 'Nc6') return { ...e, cp: 300 };
  return e;
});

describe('positionView at your turn', () => {
  it('lists the moves by games, then uci, with their share and results, and marks your move', () => {
    const rep = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const view = positionView(replies, rep, 'white', start);
    // `games`: the in-band games from the position, which every share rests on.
    expect(view).toMatchObject({ key: start, side: 'white', turn: 'yours', card: rep.cards.get(start), games: 2500 });
    expect(view.moves.map((m) => [m.uci, m.san, m.games, m.mine])).toEqual([
      ['d2d4', 'd4', 1000, false],
      ['e2e4', 'e4', 1000, true],
      ['c2c4', 'c4', 500, false],
    ]);
    expect(view.moves[1]).toMatchObject({ to: key(['e4']), share: 0.4, white: 500, draws: 100, black: 400 });
  });

  it('marks every accepted move, and lists an accepted move the bundle does not have with no games', () => {
    const accepted = new Map<PositionKey, AcceptedEntry>([
      [start, { key: start, moves: ['c2c4', 'e2e4', 'g1f3'], source: 'edited' }],
    ]);
    const rep = buildRepertoire(replies, noBook, [kingsPawn], accepted, settings(5));
    const view = positionView(replies, rep, 'white', start);
    expect(view.moves.map((m) => [m.uci, m.mine])).toEqual([
      ['d2d4', false],
      ['e2e4', true],
      ['c2c4', true],
      ['g1f3', true],
    ]);
    expect(view.moves[3]).toMatchObject({ san: 'Nf3', to: key(['Nf3']), games: 0, share: 0, white: 0, draws: 0, black: 0 });
    expect(view.moves[3]!.evaluation).toBeUndefined();
  });

  it('has no card and marks nothing at a position of yours outside the tree', () => {
    const rep = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const view = positionView(replies, rep, 'white', key(['e4', 'a6']));
    expect(view.card).toBeUndefined();
    expect(view.moves.map((m) => [m.uci, m.mine])).toEqual([['d2d4', false]]);
    expect(view.stop).toBeUndefined();
  });
});

describe("positionView at the opponent's turn", () => {
  it('puts in the tree the replies at or above the coverage goal, with their reach', () => {
    const at5 = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const view = positionView(replies, at5, 'white', key(['e4']));
    expect(view).toMatchObject({ turn: 'theirs' });
    expect(view.card).toBeUndefined();
    expect(view.moves.map((m) => [m.san, m.share, m.inTree, m.reach, m.mine])).toEqual([
      ['c5', 0.6, true, 0.6, false],
      ['e5', 0.3, true, 0.3, false],
      ['a6', 0.1, false, undefined, false],
    ]);

    // At 1 in 20 the reply played in 1 game in 10 is in the tree too.
    const at20 = buildRepertoire(replies, noBook, [kingsPawn], none, settings(20));
    const wider = positionView(replies, at20, 'white', key(['e4']));
    expect(wider.moves.map((m) => [m.san, m.inTree, m.reach])).toEqual([
      ['c5', true, 0.6],
      ['e5', true, 0.3],
      ['a6', true, 0.1],
    ]);
  });
});

describe('where the line stops in positionView', () => {
  it("is 'advantage' after a move that reaches the advantage stop", () => {
    const data = fixtureData(advantageLines, BAND_META);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, { advantageStop: 60 }));
    expect(positionView(data, rep, 'white', key(['e4', 'e5', 'Nf3'])).stop).toBe('advantage');
    expect(positionView(data, rep, 'white', key(['e4', 'c5', 'Nf3'])).stop).toBeUndefined();
  });

  it("is 'depth' after your last move within the repertoire depth", () => {
    const data = fixtureData(twoLines);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, { depth: 2 }));
    expect(positionView(data, rep, 'white', key(['e4', 'e5', 'Nf3'])).stop).toBe('depth');
    expect(positionView(data, rep, 'white', key(['e4'])).stop).toBeUndefined();
  });

  it("is 'goal' where no reply is in the tree", () => {
    const data = fixtureData(twoLines);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100));
    // The bundle has no reply after 4.c3.
    expect(positionView(data, rep, 'white', key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'])).stop).toBe('goal');
    // Every reply is below the goal: after 1.e4 at a goal of 1 in 1.5 (the most played reply has 0.6).
    const narrow = buildRepertoire(replies, noBook, [kingsPawn], none, settings(1.5));
    expect(positionView(replies, narrow, 'white', key(['e4'])).stop).toBe('goal');
  });

  it("is not 'goal' where a reply's position is in the tree by another order, even if no reply is followed", () => {
    // 1.e4 c5 2.Nf3 has 30 games of replies (fewer than minGames), so none is followed from it;
    // its reply 2…d6 reaches the position of 1.e4 d6 2.Nf3 c5, which is in the tree.
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 400 },
      { line: ['e4'], san: 'c5', games: 300 },
      { line: ['e4'], san: 'd6', games: 300 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 400 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 300 },
      { line: ['e4', 'd6'], san: 'Nf3', games: 300 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 30 },
      { line: ['e4', 'd6', 'Nf3'], san: 'c5', games: 300 },
      { line: ['e4', 'd6', 'Nf3', 'c5'], san: 'd4', games: 300 },
    ]);
    const s = settings(100);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, s);
    const view = positionView(data, rep, 'white', key(['e4', 'c5', 'Nf3']));
    expect(view.moves.map((m) => [m.san, m.inTree, m.reach])).toEqual([['d6', true, 0.3]]);
    expect(view.stop).toBeUndefined();
    expect(lineEnd(data, rep, 'white', key(['e4', 'c5', 'Nf3']), s)).toBeUndefined();
  });

  it("is 'goal' after an accepted move the bundle does not have", () => {
    // 1.Nf3 is your move at the start; the bundle has no games with it, so no reply follows.
    const accepted = new Map<PositionKey, AcceptedEntry>([[start, { key: start, moves: ['g1f3'], source: 'edited' }]]);
    const s = settings(5);
    const rep = buildRepertoire(replies, noBook, [kingsPawn], accepted, s);
    expect(rep.sides.white.reach.get(key(['Nf3']))).toBe(1);
    const view = positionView(replies, rep, 'white', key(['Nf3']));
    expect(view).toMatchObject({ turn: 'theirs', moves: [], stop: 'goal' });
    expect(lineEnd(replies, rep, 'white', key(['Nf3']), s)).toEqual({ stop: 'goal' });
    // At depth 1 the depth stop is the reason instead.
    const shallow = buildRepertoire(replies, noBook, [kingsPawn], accepted, settings(5, { depth: 1 }));
    expect(positionView(replies, shallow, 'white', key(['Nf3'])).stop).toBe('depth');
  });

  it('is not set at your turn, nor at a position outside the tree', () => {
    const data = fixtureData(twoLines);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, { depth: 2 }));
    expect(positionView(data, rep, 'white', key(['e4', 'e5'])).stop).toBeUndefined();
    expect(positionView(data, rep, 'white', key(['d4'])).stop).toBeUndefined();
  });
});

describe('win percentages in positionView', () => {
  it('are from your side: Black sees 25% where White sees 75%', () => {
    const white = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const sicilian = pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);
    const black = buildRepertoire(replies, noBook, [sicilian], none, settings(5));
    const afterC5 = { cp: 300, depth: 30 };

    // After 1…c5, +300 cp from White's view.
    const asWhite = positionView(replies, white, 'white', key(['e4'])).moves.find((m) => m.san === 'c5')!;
    const asBlack = positionView(replies, black, 'black', key(['e4'])).moves.find((m) => m.san === 'c5')!;
    expect(asWhite.evaluation).toEqual(afterC5);
    expect(asBlack.evaluation).toEqual(afterC5);
    expect(asWhite.win).toBeCloseTo(75, 0);
    expect(asBlack.win).toBeCloseTo(25, 0);
    expect(asWhite.win! + asBlack.win!).toBeCloseTo(100, 12);
    expect(asWhite.win).toBe(winPercent(afterC5, 'white'));

    // The position's own: 1…c5 is played and the view is the position after it.
    expect(positionView(replies, white, 'white', key(['e4', 'c5'])).win).toBe(winPercent(afterC5, 'white'));
    expect(positionView(replies, black, 'black', key(['e4', 'c5'])).win).toBe(winPercent(afterC5, 'black'));
  });

  it('are left out where there is no evaluation', () => {
    const rep = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const view = positionView(replies, rep, 'white', key(['e4']));
    expect(view.moves.find((m) => m.san === 'e5')!.win).toBeUndefined();
    expect(positionView(replies, rep, 'white', key(['e4', 'e5'])).win).toBeUndefined();
  });
});

describe('lineEnd', () => {
  it("gives the advantage stop with the estimate's numbers, judged where the position entered the tree", () => {
    const data = fixtureData(advantageLines, BAND_META);
    const s = settings(100, { advantageStop: 60 });
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, s);
    const target = key(['e4', 'e5', 'Nf3']);
    const estimate = practicalEstimate(data, PRACTICAL_800_999_RAPID, 'white', target, 3, 0.6, s);
    expect(lineEnd(data, rep, 'white', target, s)).toEqual({
      stop: 'advantage',
      expected: estimate.expected,
      points: 450,
      games: 600,
    });
  });

  it('gives checkmate when your move mates', () => {
    const line = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'];
    const data = fixtureData(
      [
        { line: [], san: 'e4', games: 1000 },
        ...line.slice(1).map((san, i) => ({ line: line.slice(0, i + 1), san, games: 1000 })),
        { line, san: 'Qxf7#', games: 1000, black: 1000 },
      ],
      BAND_META,
    );
    const s = settings(100, { advantageStop: 90 });
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, s);
    expect(lineEnd(data, rep, 'white', key([...line, 'Qxf7#']), s)).toEqual({ stop: 'checkmate' });
  });

  it('gives the repertoire depth and the coverage goal, and nothing where the line goes on', () => {
    const data = fixtureData(twoLines);
    const s2 = settings(100, { depth: 2 });
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, s2);
    expect(lineEnd(data, rep, 'white', key(['e4', 'e5', 'Nf3']), s2)).toEqual({ stop: 'depth', depth: 2 });
    expect(lineEnd(data, rep, 'white', key(['e4']), s2)).toBeUndefined();
    const full = buildRepertoire(data, noBook, [kingsPawn], none, settings(100));
    expect(lineEnd(data, full, 'white', key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3']), settings(100))).toEqual({
      stop: 'goal',
    });
  });
});

describe('nextOpenBranch', () => {
  const data = fixtureData(twoLines);
  const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100));
  const e5Line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'];
  const c5Line = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4'];
  const keysOf = (sans: string[]) => sans.map((_, i) => key(sans.slice(0, i + 1)));
  const sansOf = (path: { san: string }[] | undefined) => path?.map((m) => m.san);

  it('goes into the nearest reply on the current line whose position you have not walked', () => {
    const walked = new Set([start, ...keysOf(e5Line)]);
    const path = rep.cards.get(key(e5Line.slice(0, 6)))!.path;
    const current = [...path, { uci: 'c2c3', san: 'c3' }];
    expect(sansOf(nextOpenBranch(data, rep, 'white', current, walked))).toEqual(['e4', 'c5']);
  });

  it('else goes to the most reached position of yours not walked, anywhere in the tree', () => {
    // The e5 line is walked, and the c5 line as far as 1…c5: nothing is open on the e5 line.
    const walked = new Set([start, ...keysOf(e5Line), key(['e4', 'c5'])]);
    const current = rep.cards.get(key(e5Line.slice(0, 6)))!.path;
    expect(sansOf(nextOpenBranch(data, rep, 'white', current, walked))).toEqual(['e4', 'c5', 'Nf3', 'd6']);
  });

  it('is undefined when every position of yours has been walked', () => {
    const walked = new Set([start, ...keysOf(e5Line), ...keysOf(c5Line)]);
    expect(nextOpenBranch(data, rep, 'white', [], walked)).toBeUndefined();
  });
});

describe('droppedCards', () => {
  it('gives the cards of the first repertoire that the second no longer has', () => {
    const before = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    // 1.d4 instead of 1.e4: the bundle has no replies after 1.d4, so both cards after 1.e4 drop.
    const d4 = new Map<PositionKey, AcceptedEntry>([[start, { key: start, moves: ['d2d4'], source: 'edited' }]]);
    const after = buildRepertoire(replies, noBook, [kingsPawn], d4, settings(5));
    expect(droppedCards(before, after)).toEqual([key(['e4', 'c5']), key(['e4', 'e5'])]);
    expect(droppedCards(after, before)).toEqual([]);
  });

  it('is empty when the followed move stays', () => {
    const before = buildRepertoire(replies, noBook, [kingsPawn], none, settings(5));
    const also = new Map<PositionKey, AcceptedEntry>([[start, { key: start, moves: ['e2e4', 'd2d4'], source: 'edited' }]]);
    expect(droppedCards(before, buildRepertoire(replies, noBook, [kingsPawn], also, settings(5)))).toEqual([]);
  });
});
