import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildEcoGraph,
  buildRepertoire,
  coveredReplies,
  droppedCards,
  pickRemovalSwitches,
  expectedScore,
  keyAfterMoves,
  practicalEstimate,
  PRACTICAL_800_999_RAPID,
  type AcceptedEntry,
  type Card,
  type EcoGraph,
  type EcoLine,
  type Pick,
  type PositionKey,
  type Repertoire,
  type RepertoireSettings,
  playFromKey,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';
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
/**
 * Unless a test sets them: depth 15, the most (it still ends White's tree after the 15th move, at
 * ply 30, which no fixture here reaches), and an advantage stop above 100%, which never applies.
 */
const settings = (coverage: number, minGames = 50, stops: Partial<RepertoireSettings> = {}): RepertoireSettings => ({
  coverage,
  minGames,
  depth: 15,
  advantageStop: 101,
  ...stops,
});

const kingsPawn = pick(1, 'white', 'B00', "King's Pawn Game", ['e4']);
const italian = pick(1, 'white', 'C50', 'Italian Game', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
const ruyLopez = pick(2, 'white', 'C60', 'Ruy Lopez', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
const alapin = pick(2, 'white', 'B22', 'Sicilian Defense: Alapin Variation', ['e4', 'c5', 'c3']);

let eco: EcoGraph;
/** No ECO lines: no position has theory after it, so book first never applies. */
let noBook: EcoGraph;
beforeAll(() => {
  const empty = buildEcoGraph([]);
  if (!empty.ok) throw new Error(JSON.stringify(empty.error));
  noBook = empty.value;
  const graph = buildEcoGraph(loadVendoredEco());
  if (!graph.ok) throw new Error(JSON.stringify(graph.error));
  eco = graph.value;
});

// After 1.e4 the in-band replies sum to 1,000 games: c5 600, e5 300, a6 100.
const e4Replies = fixtureData([
  { line: [], san: 'e4', games: 1000, cp: 30 },
  { line: ['e4'], san: 'c5', games: 600 },
  { line: ['e4'], san: 'e5', games: 300 },
  { line: ['e4'], san: 'a6', games: 100 },
  { line: ['e4', 'c5'], san: 'Nf3', games: 600 },
  { line: ['e4', 'e5'], san: 'Nf3', games: 300 },
  { line: ['e4', 'a6'], san: 'd4', games: 100 },
]);

describe('buildRepertoire', () => {
  it('leaves out opponent replies below the coverage goal', () => {
    const rep = buildRepertoire(e4Replies, eco, [kingsPawn], none, settings(5));
    expect([...rep.cards.keys()]).toEqual([start, key(['e4', 'c5']), key(['e4', 'e5'])]);
    expect(rep.cards.get(key(['e4', 'c5']))!.reach).toBeCloseTo(0.6, 12);
    expect(rep.cards.get(key(['e4', 'e5']))!.reach).toBeCloseTo(0.3, 12);
    expect(rep.cards.has(key(['e4', 'a6']))).toBe(false);
    expect(rep.sides.white.reach.has(key(['e4', 'a6']))).toBe(false);
    expect(rep.sides.black.reach.size).toBe(0);
    expect(rep.conflicts).toEqual([]);
  });

  it('keeps a reply whose reach equals the coverage goal', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 750 },
      { line: ['e4'], san: 'e5', games: 250 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 750 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 250 },
    ]);
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(4));
    expect(rep.cards.get(key(['e4', 'e5']))?.reach).toBe(0.25);
  });

  it('gives a card the move of the pick with its bundle numbers', () => {
    const rep = buildRepertoire(e4Replies, eco, [kingsPawn], none, settings(5));
    expect(rep.cards.get(start)).toEqual({
      key: start,
      side: 'white',
      accepted: ['e2e4'],
      reason: { uci: 'e2e4', san: 'e4', games: 1000, share: 1, evaluation: { cp: 30, depth: 30 }, rule: 'pick', pickId: 1 },
      reach: 1,
      ply: 0,
      path: [],
      name: '',
      pickId: 1,
    });
    const afterC5 = rep.cards.get(key(['e4', 'c5']))!;
    expect(afterC5).toMatchObject({
      accepted: ['g1f3'],
      reason: { san: 'Nf3', rule: 'popular-no-eval' },
      ply: 2,
      path: [
        { uci: 'e2e4', san: 'e4' },
        { uci: 'c7c5', san: 'c5' },
      ],
      pickId: 1,
    });
  });

  it('adds no opponent replies where they have fewer than minGames games behind them', () => {
    const rep = buildRepertoire(e4Replies, eco, [kingsPawn], none, settings(5, 2000));
    expect([...rep.cards.keys()]).toEqual([start]);
    expect([...rep.sides.white.reach.keys()]).toEqual([start, key(['e4'])]);
  });

  it('sums the reach of transposed move orders', () => {
    // 1.d4 Nf6 (0.6) 2.c4 e6 (0.5) and 1.d4 e6 (0.4) 2.c4 Nf6 (1.0) reach one position: 0.3 + 0.4.
    const data = fixtureData([
      { line: [], san: 'd4', games: 1000 },
      { line: ['d4'], san: 'Nf6', games: 600 },
      { line: ['d4'], san: 'e6', games: 400 },
      { line: ['d4', 'Nf6'], san: 'c4', games: 600 },
      { line: ['d4', 'e6'], san: 'c4', games: 400 },
      { line: ['d4', 'Nf6', 'c4'], san: 'e6', games: 300 },
      { line: ['d4', 'Nf6', 'c4'], san: 'g6', games: 300 },
      { line: ['d4', 'e6', 'c4'], san: 'Nf6', games: 400 },
      { line: ['d4', 'Nf6', 'c4', 'e6'], san: 'Nc3', games: 700 },
    ]);
    const rep = buildRepertoire(data, eco, [pick(1, 'white', 'A40', "Queen's Pawn Game", ['d4'])], none, settings(100));
    const merged = key(['d4', 'Nf6', 'c4', 'e6']);
    expect(key(['d4', 'e6', 'c4', 'Nf6'])).toBe(merged);
    const card = rep.cards.get(merged)!;
    expect(card.reach).toBeCloseTo(0.7, 12);
    expect(rep.sides.white.reach.get(merged)).toBeCloseTo(0.7, 12);
    expect(rep.sides.white.parents.get(merged)).toEqual([
      { from: key(['d4', 'Nf6', 'c4']), uci: 'e7e6', san: 'e6' },
      { from: key(['d4', 'e6', 'c4']), uci: 'g8f6', san: 'Nf6' },
    ]);
    // The path follows the larger share of the reach: 0.4 through 1…e6.
    expect(card.path.map((m) => m.san)).toEqual(['d4', 'e6', 'c4', 'Nf6']);
    expect(card.ply).toBe(4);
  });

  it('sums transposed arrivals before comparing them with the goal', () => {
    // Coverage 2 (goal 0.5): 1.d4 Nf6 (0.5) 2.c4 e6 (0.6) gives 0.3 and 1.d4 e6 (0.5) 2.c4 Nf6 (0.8)
    // gives 0.4; each is below the goal, their sum 0.7 is not.
    const data = fixtureData([
      { line: [], san: 'd4', games: 1000 },
      { line: ['d4'], san: 'Nf6', games: 500 },
      { line: ['d4'], san: 'e6', games: 500 },
      { line: ['d4', 'Nf6'], san: 'c4', games: 500 },
      { line: ['d4', 'e6'], san: 'c4', games: 500 },
      { line: ['d4', 'Nf6', 'c4'], san: 'e6', games: 300 },
      { line: ['d4', 'Nf6', 'c4'], san: 'g6', games: 200 },
      { line: ['d4', 'e6', 'c4'], san: 'Nf6', games: 400 },
      { line: ['d4', 'e6', 'c4'], san: 'd5', games: 100 },
      { line: ['d4', 'Nf6', 'c4', 'e6'], san: 'Nc3', games: 700 },
    ]);
    const rep = buildRepertoire(data, eco, [pick(1, 'white', 'A40', "Queen's Pawn Game", ['d4'])], none, settings(2));
    const merged = key(['d4', 'Nf6', 'c4', 'e6']);
    expect(rep.cards.get(merged)?.reach).toBeCloseTo(0.7, 12);
    expect(rep.sides.white.parents.get(merged)).toHaveLength(2);
  });

  it('ignores a move back into a position reached at an earlier ply', () => {
    const data = fixtureData([
      { line: [], san: 'Nf3', games: 100 },
      { line: ['Nf3'], san: 'Nf6', games: 100 },
      { line: ['Nf3', 'Nf6'], san: 'Ng1', games: 100 },
      { line: ['Nf3', 'Nf6', 'Ng1'], san: 'Ng8', games: 100 },
    ]);
    expect(key(['Nf3', 'Nf6', 'Ng1', 'Ng8'])).toBe(start);
    const rep = buildRepertoire(data, eco, [pick(1, 'white', 'A04', 'Zukertort Opening', ['Nf3'])], none, settings(100));
    expect(rep.sides.white.reach.get(start)).toBe(1);
    expect(rep.sides.white.parents.get(start) ?? []).toEqual([]);
    expect([...rep.cards.keys()]).toEqual([start, key(['Nf3', 'Nf6'])]);
    expect(rep.cards.get(start)!.ply).toBe(0);
  });

  it('follows only the line of a Black pick before your first move', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 700 },
      { line: [], san: 'd4', games: 300 },
      { line: ['e4'], san: 'c5', games: 700 },
      { line: ['d4'], san: 'd5', games: 300 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
      { line: ['e4', 'c5'], san: 'Nc3', games: 300 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 400 },
      { line: ['e4', 'c5', 'Nc3'], san: 'Nc6', games: 300 },
    ]);
    const sicilian = pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);
    const rep = buildRepertoire(data, eco, [sicilian], none, settings(100));
    expect([...rep.cards.keys()]).toEqual([key(['e4']), key(['e4', 'c5', 'Nf3']), key(['e4', 'c5', 'Nc3'])]);
    expect(rep.cards.get(key(['e4']))).toMatchObject({ side: 'black', accepted: ['c7c5'], reach: 0.7, ply: 1, pickId: 1 });
    expect(rep.cards.get(key(['e4']))!.reason).toMatchObject({ rule: 'pick', games: 700, share: 1 });
    expect(rep.cards.get(key(['e4', 'c5', 'Nf3']))!.reach).toBeCloseTo(0.4, 12);
    expect(rep.sides.black.reach.has(key(['d4']))).toBe(false);
    expect(rep.sides.white.reach.size).toBe(0);
  });

  it('plays an accepted move before the move of a pick', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 600 },
      { line: [], san: 'd4', games: 400 },
      { line: ['e4'], san: 'e5', games: 600 },
      { line: ['d4'], san: 'd5', games: 400 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 600 },
      { line: ['d4', 'd5'], san: 'c4', games: 400 },
    ]);
    const accepted = new Map<PositionKey, AcceptedEntry>([
      [start, { key: start, moves: ['d2d4', 'e2e4'], source: 'edited' }],
      [key(['d4', 'd5']), { key: key(['d4', 'd5']), moves: ['c2c4'], source: 'introduced' }],
    ]);
    const rep = buildRepertoire(data, eco, [kingsPawn], accepted, settings(100));
    expect([...rep.cards.keys()]).toEqual([start, key(['d4', 'd5'])]);
    expect(rep.cards.get(start)).toMatchObject({
      accepted: ['d2d4', 'e2e4'],
      reason: { uci: 'd2d4', san: 'd4', games: 400, share: 0.4, rule: 'edited' },
    });
    expect(rep.cards.get(key(['d4', 'd5']))!.reason).toMatchObject({ uci: 'c2c4', games: 400, share: 1, rule: 'introduced' });
  });

  it('keeps the move of the earlier pick when two picks disagree, and reports it', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 1000 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 1000 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 1000 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bb5', games: 600 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 400 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Bc5', games: 400 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], san: 'a6', games: 600 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], san: 'c3', games: 400 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'], san: 'Ba4', games: 600 },
    ]);
    const atNc6 = key(['e4', 'e5', 'Nf3', 'Nc6']);
    const rep = buildRepertoire(data, eco, [ruyLopez, italian], none, settings(100));
    expect(rep.cards.get(atNc6)).toMatchObject({ accepted: ['f1c4'], reason: { san: 'Bc4', rule: 'pick', games: 400, share: 0.4 } });
    expect(rep.cards.get(atNc6)!.reason.pickId).toBe(1);
    expect(rep.conflicts).toEqual([{ pickId: 2, key: atNc6, kept: { pickId: 1 } }]);
    expect(rep.cards.has(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']))).toBe(true);
    expect(rep.cards.has(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']))).toBe(false);
  });

  it('reports a pick whose move differs from an accepted move', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 1000 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 1000 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 1000 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bb5', games: 600 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 400 },
    ]);
    const atNc6 = key(['e4', 'e5', 'Nf3', 'Nc6']);
    const learned = (moves: string[]) =>
      new Map<PositionKey, AcceptedEntry>([[atNc6, { key: atNc6, moves, source: 'introduced' }]]);

    const italianAfterLearned = buildRepertoire(data, eco, [italian], learned(['f1b5']), settings(100));
    expect(italianAfterLearned.cards.get(atNc6)).toMatchObject({ accepted: ['f1b5'], reason: { san: 'Bb5', rule: 'introduced' } });
    expect(italianAfterLearned.conflicts).toEqual([{ pickId: 1, key: atNc6, kept: 'accepted' }]);

    // Bb5 is the Ruy Lopez's move: only the Italian disagrees with what you play.
    const bothAfterLearned = buildRepertoire(data, eco, [italian, ruyLopez], learned(['f1b5']), settings(100));
    expect(bothAfterLearned.conflicts).toEqual([{ pickId: 1, key: atNc6, kept: 'accepted' }]);

    // A pick's move among the accepted moves is no conflict.
    const severalAccepted = buildRepertoire(data, eco, [italian, ruyLopez], learned(['f1b5', 'f1c4']), settings(100));
    expect(severalAccepted.conflicts).toEqual([]);
  });

  it('ignores a pick none of whose moves replay', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 700 },
      { line: [], san: 'd4', games: 300 },
      { line: ['e4'], san: 'c5', games: 700 },
      { line: ['d4'], san: 'd5', games: 300 },
    ]);
    for (const sans of [['Nf6?!'], ['e5'], []]) {
      const rep = buildRepertoire(data, eco, [pick(1, 'black', 'X00', 'Line A', sans)], none, settings(100));
      expect(rep.cards.size).toBe(0);
      expect(rep.sides.black.reach.size).toBe(0);
    }
    const sicilian = pick(2, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);
    const withInvalid = buildRepertoire(data, eco, [pick(1, 'black', 'X00', 'Line A', ['e5']), sicilian], none, settings(100));
    expect(withInvalid).toEqual(buildRepertoire(data, eco, [sicilian], none, settings(100)));
    expect(withInvalid.sides.black.reach.has(key(['d4']))).toBe(false);
  });

  it('reads castling in either UCI form and skips accepted moves that are not legal', () => {
    const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 1000 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 1000 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 1000 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 1000 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Bc5', games: 1000 },
      { line, san: 'O-O', games: 600 },
      { line, san: 'c3', games: 400 },
    ]);
    const atBc5 = key(line);
    const entries = (moves: Record<string, string[]>) =>
      new Map<PositionKey, AcceptedEntry>(
        Object.entries(moves).map(([k, m]) => [k as PositionKey, { key: k as PositionKey, moves: m, source: 'edited' }]),
      );

    const castling = buildRepertoire(data, eco, [italian], entries({ [atBc5]: ['e1h1', 'c2c3'] }), settings(100));
    expect(castling.cards.get(atBc5)).toMatchObject({
      accepted: ['e1g1', 'c2c3'],
      reason: { uci: 'e1g1', san: 'O-O', games: 600, share: 0.6, rule: 'edited' },
    });

    const partlyIllegal = buildRepertoire(data, eco, [italian], entries({ [start]: ['e2e5', 'e2e4'] }), settings(100));
    expect(partlyIllegal.cards.get(start)).toMatchObject({ accepted: ['e2e4'], reason: { uci: 'e2e4', rule: 'edited' } });

    // No legal accepted move left: the card falls back to the pick, as if there were no entry.
    const allIllegal = buildRepertoire(data, eco, [italian], entries({ [start]: ['e2e5'] }), settings(100));
    expect(allIllegal.cards.get(start)).toMatchObject({ accepted: ['e2e4'], reason: { uci: 'e2e4', rule: 'pick', pickId: 1 } });
  });

  it('builds one card per position from two picks that share their first moves', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 500 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
      { line: ['e4', 'c5'], san: 'c3', games: 100 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 500 },
      { line: ['e4', 'c5', 'c3'], san: 'Nf6', games: 100 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 400 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bb5', games: 300 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 200 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Bc5', games: 200 },
      { line: ['e4', 'c5', 'c3', 'Nf6'], san: 'e5', games: 100 },
    ]);
    // Italian and Ruy Lopez share 1.e4 e5 2.Nf3 Nc6: the cards there appear once, and adding the
    // later pick adds no card (it disagrees only at 2…Nc6, where the earlier pick wins).
    const italianOnly = buildRepertoire(data, eco, [italian], none, settings(100));
    const both = buildRepertoire(data, eco, [italian, ruyLopez], none, settings(100));
    expect([...both.cards.keys()]).toEqual([...italianOnly.cards.keys()]);
    expect(both.cards).toEqual(italianOnly.cards);
    expect(both.sides.white.parents.get(key(['e4', 'e5', 'Nf3', 'Nc6']))).toHaveLength(1);
    for (const card of both.cards.values()) expect(card.pickId).toBe(1);
    expect(both.conflicts).toEqual([{ pickId: 2, key: key(['e4', 'e5', 'Nf3', 'Nc6']), kept: { pickId: 1 } }]);
    expect(both.cards.get(key(['e4', 'e5']))!.reason).toMatchObject({ san: 'Nf3', rule: 'pick' });

    // Italian and Alapin share 1.e4: one card at the start, and both continuations below it.
    const withAlapin = buildRepertoire(data, eco, [italian, alapin], none, settings(100));
    expect(withAlapin.conflicts).toEqual([]);
    expect(withAlapin.cards.get(start)!.accepted).toEqual(['e2e4']);
    expect(withAlapin.cards.get(key(['e4', 'e5']))!.reason).toMatchObject({ san: 'Nf3', rule: 'pick' });
    // The move after 1.e4 c5 comes from the Alapin (id 2); the card's scope owner is still pick 1.
    expect(withAlapin.cards.get(key(['e4', 'c5']))!.reason).toMatchObject({ san: 'c3', rule: 'pick', pickId: 2 });
    expect(withAlapin.cards.get(key(['e4', 'c5']))!.pickId).toBe(1);
    expect(withAlapin.cards.get(key(['e4', 'e5']))!.reason.pickId).toBe(1);
    expect(withAlapin.cards.has(key(['e4', 'c5', 'c3', 'Nf6']))).toBe(true);
    expect(italianOnly.cards.get(key(['e4', 'c5']))!.reason).toMatchObject({ san: 'Nf3', rule: 'popular-no-eval' });
  });

  it('names cards by the deepest ECO line on their path', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'e5', games: 500 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 500 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 500 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'h6', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'h5', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h6'], san: 'd4', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h5'], san: 'd4', games: 250 },
    ]);
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100));
    expect(rep.cards.get(start)!.name).toBe('');
    expect(rep.cards.get(key(['e4', 'c5']))!.name).toBe('Sicilian Defense');
    expect(rep.cards.get(key(['e4', 'e5', 'Nf3', 'Nc6']))!.name).toBe("King's Knight Opening: Normal Variation");
    expect(rep.cards.get(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h6']))!.name).toBe('Italian Game: Anti-Fried Liver Defense');
    expect(rep.cards.get(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'h5']))!.name).toBe('Italian Game');
  });

  it('treats an empty ECO name as no name and keeps the name from before it', () => {
    const line = (name: string, sans: string[]): EcoLine =>
      ({ eco: 'X00', name, pgn: sans.join(' '), sans, source: { file: 'x.tsv', line: 2 } });
    const named = buildEcoGraph([line('Line A', ['e4']), line('', ['e4', 'e5']), line('', ['e4', 'c5'])]);
    if (!named.ok) throw new Error(JSON.stringify(named.error));
    const rep = buildRepertoire(e4Replies, named.value, [kingsPawn], none, settings(100));
    expect(rep.cards.get(start)!.name).toBe('');
    expect(rep.cards.get(key(['e4', 'e5']))!.name).toBe('Line A');
    expect(rep.cards.get(key(['e4', 'c5']))!.name).toBe('Line A');
  });

  it('makes a card from a picked move where the bundle has no moves', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 1000 },
    ]);
    const rep = buildRepertoire(data, eco, [italian], none, settings(100));
    expect([...rep.cards.keys()]).toEqual([start, key(['e4', 'e5'])]);
    expect(rep.cards.get(key(['e4', 'e5']))!.reason).toEqual({ uci: 'g1f3', san: 'Nf3', games: 0, share: 0, rule: 'pick', pickId: 1 });
    expect(rep.sides.white.reach.get(key(['e4', 'e5', 'Nf3']))).toBe(1);
  });

  it('builds White after 1.e4 at 1 in 100 from the committed bundle', () => {
    const data = loadBundleData();
    const t0 = performance.now();
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100));
    const ms = performance.now() - t0;
    console.info(`repertoire for 1.e4 at 1 in 100: ${rep.cards.size} cards in ${ms.toFixed(1)} ms`);
    // 67 = the start card (1.e4, from the pick) + 66 Practical cards (rebuilt bundle, evaluation
    // fix e71c155; 64 before it); the F3 prototype reported 63.
    expect(rep.cards.size).toBe(67);
    expect(rep.cards.size).toBeGreaterThanOrEqual(40);
    expect(rep.cards.size).toBeLessThanOrEqual(90);
    for (const card of rep.cards.values()) {
      expect(card.side).toBe('white');
      expect(card.reach).toBeGreaterThanOrEqual(1 / 100);
      // No ECO line ends at the start position, so only the start card has no name.
      if (card.key !== start) expect(card.name).not.toBe('');
    }
  });
});

// Two White lines of three moves each, without evaluations: 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3 (0.6)
// and 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Nxd4 (0.4).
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

/** `twoLines` with changes to some of its moves: evaluations (White's view) after them, results. */
function twoLinesWith(changes: [line: string[], san: string, change: Partial<FixtureEntry>][]): FixtureEntry[] {
  return twoLines.map((e) => {
    const found = changes.find(([line, san]) => e.line.join(' ') === line.join(' ') && e.san === san);
    return found ? { ...e, ...found[2] } : e;
  });
}

/**
 * `twoLines` where your 600 games with 2.Nf3 after 1.e4 e5 score 450 points (400 wins, 100 draws)
 * and the position after 2…Nc6 is +300 cp.
 */
const advantageLines = twoLinesWith([
  [['e4', 'e5'], 'Nf3', { white: 400, draws: 100, black: 100 }],
  [['e4', 'e5', 'Nf3'], 'Nc6', { cp: 300 }],
]);

const model = PRACTICAL_800_999_RAPID;

// A Black line after 1.e4 only: 1.e4 (0.7) c5 2.Nf3 (0.4) d6 or 2.Nc3 (0.3) Nc6; 1.d4 (0.3) d5.
const blackLines = fixtureData([
  { line: [], san: 'e4', games: 700 },
  { line: [], san: 'd4', games: 300 },
  { line: ['e4'], san: 'c5', games: 700 },
  { line: ['d4'], san: 'd5', games: 300 },
  { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
  { line: ['e4', 'c5'], san: 'Nc3', games: 300 },
  { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 400 },
  { line: ['e4', 'c5', 'Nc3'], san: 'Nc6', games: 300 },
]);
const sicilian = pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);

/** Each card's ply and stop, in tree order. */
function stopsOf(rep: Repertoire): [ply: number, stop: Card['stop']][] {
  return [...rep.cards.values()].map((c) => [c.ply, c.stop]);
}

describe('where a line stops (§4.2)', () => {
  it('depth 1 gives only your first move', () => {
    const white = buildRepertoire(fixtureData(twoLines), eco, [kingsPawn], none, settings(100, 50, { depth: 1 }));
    expect([...white.cards.keys()]).toEqual([start]);
    expect(white.cards.get(start)!.stop).toBe('depth');
    // The position after your move stays in the tree; no reply is followed from it.
    expect([...white.sides.white.reach.keys()]).toEqual([start, key(['e4'])]);

    const black = buildRepertoire(blackLines, eco, [sicilian], none, settings(100, 50, { depth: 1 }));
    expect([...black.cards.keys()]).toEqual([key(['e4'])]);
    expect(black.cards.get(key(['e4']))!.stop).toBe('depth');
    expect([...black.sides.black.reach.keys()]).toEqual([start, key(['e4']), key(['e4', 'c5'])]);
  });

  it('depth 2 gives two of your moves', () => {
    const white = buildRepertoire(fixtureData(twoLines), eco, [kingsPawn], none, settings(100, 50, { depth: 2 }));
    expect([...white.cards.keys()]).toEqual([start, key(['e4', 'e5']), key(['e4', 'c5'])]);
    expect(stopsOf(white)).toEqual([
      [0, undefined],
      [2, 'depth'],
      [2, 'depth'],
    ]);
    expect(white.sides.white.reach.has(key(['e4', 'e5', 'Nf3']))).toBe(true);
    expect(white.sides.white.reach.has(key(['e4', 'e5', 'Nf3', 'Nc6']))).toBe(false);

    const black = buildRepertoire(blackLines, eco, [sicilian], none, settings(100, 50, { depth: 2 }));
    expect([...black.cards.keys()]).toEqual([key(['e4']), key(['e4', 'c5', 'Nf3']), key(['e4', 'c5', 'Nc3'])]);
    expect(stopsOf(black)).toEqual([
      [1, undefined],
      [3, 'depth'],
      [3, 'depth'],
    ]);
  });

  it('gives your move numbers up to the depth and no further', () => {
    for (const depth of [3, 4, 15]) {
      const rep = buildRepertoire(fixtureData(twoLines), eco, [kingsPawn], none, settings(100, 50, { depth }));
      const plies = [...rep.cards.values()].map((c) => c.ply);
      expect(Math.max(...plies)).toBe(Math.min(2 * (depth - 1), 6));
      for (const card of rep.cards.values()) {
        expect(card.stop).toBe(card.ply === 2 * (depth - 1) ? 'depth' : undefined);
      }
    }
  });

  it('a line stops after a move that reaches the advantage at your rating', () => {
    // After 1.e4 e5 2.Nf3 (ply 3): your 600 games there score 450 points; the one reply 2…Nc6 is
    // followed by +300 cp (ply 4, White to move).
    const data = fixtureData(advantageLines, BAND_META);
    const prior = expectedScore(model, { cp: 300, depth: 30 }, 'white', 4);
    const expected = (model.m * prior + 450) / (model.m + 600);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
    expect(rep.cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
    expect(rep.sides.white.reach.get(key(['e4', 'e5', 'Nf3']))).toBeCloseTo(0.6, 12);
    expect(rep.sides.white.reach.has(key(['e4', 'e5', 'Nf3', 'Nc6']))).toBe(false);
    expect([...rep.cards.keys()]).toEqual([
      start,
      key(['e4', 'e5']),
      key(['e4', 'c5']),
      key(['e4', 'c5', 'Nf3', 'd6']),
      key(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']),
    ]);
    for (const card of rep.cards.values()) if (card.key !== key(['e4', 'e5'])) expect(card.stop).toBeUndefined();

    // The stop is the estimate's, judged on the position with its ply and tree reach.
    const target = key(['e4', 'e5', 'Nf3']);
    const estimate = practicalEstimate(data, model, 'white', target, 3, 0.6, settings(100, 50, { advantageStop: 60 }));
    expect(estimate).toMatchObject({ priorFrom: 'replies', games: 600, points: 450, refutedBy: [], stops: true });
    expect(estimate.expected).toBeCloseTo(expected, 14);

    // Just above the expected score the line goes on; just below it stops.
    const above = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, 50, { advantageStop: Math.ceil(expected * 100) }));
    expect(above.cards.size).toBe(7);
    for (const card of above.cards.values()) expect(card.stop).toBeUndefined();
    const below = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, 50, { advantageStop: Math.floor(expected * 100) }));
    expect(below.cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
  });

  it('the advantage stop is off when no pinned model matches the bundle', () => {
    const off = buildRepertoire(fixtureData(twoLinesWith([]), BAND_META), noBook, [kingsPawn], none, settings(100));
    for (const meta of [[], [['rating_band', '1000-1200'], ['time_control', 'rapid']]] as const) {
      const rep = buildRepertoire(fixtureData(advantageLines, meta), noBook, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
      expect(rep.cards.size).toBe(off.cards.size);
      for (const card of rep.cards.values()) expect(card.stop).toBeUndefined();
    }
  });

  it('the advantage is measured for your side', () => {
    // Black's 1…e5 (ply 2): your 600 games score 450 points; after 2.Nf3 (ply 3, Black to move)
    // −300 cp scores 0.67 for Black through the curve and +300 cp scores 0.29.
    const e5 = pick(1, 'black', 'C20', "King's Pawn Game", ['e4', 'e5']);
    const black = (cp: number) => fixtureData(twoLinesWith([
      [['e4'], 'e5', { white: 150, black: 450 }],
      [['e4', 'e5'], 'Nf3', { cp }],
    ]), BAND_META);
    const stops = buildRepertoire(black(-300), noBook, [e5], none, settings(100, 50, { advantageStop: 60 }));
    expect([...stops.cards.keys()]).toEqual([key(['e4'])]);
    expect(stops.cards.get(key(['e4']))!.stop).toBe('advantage');
    expect(stops.sides.black.reach.get(key(['e4', 'e5']))).toBe(1);

    // +300 cp after 2.Nf3 leaves Black below 0.5: a covered refutation, the line goes on.
    const goesOn = buildRepertoire(black(300), noBook, [e5], none, settings(100, 50, { advantageStop: 60 }));
    expect([...goesOn.cards.keys()]).toEqual([key(['e4']), key(['e4', 'e5', 'Nf3']), key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])]);
    for (const card of goesOn.cards.values()) expect(card.stop).toBeUndefined();
  });

  it('a position with no evaluation and no games at your rating never stops a line', () => {
    const unevaluated = buildRepertoire(fixtureData(twoLines, BAND_META), noBook, [kingsPawn], none, settings(100, 50, { advantageStop: 55 }));
    expect(unevaluated).toEqual(buildRepertoire(fixtureData(twoLines, BAND_META), noBook, [kingsPawn], none, settings(100)));
  });

  it('the advantage wins when both stops apply', () => {
    const data = fixtureData(advantageLines, BAND_META);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(100, 50, { depth: 2, advantageStop: 60 }));
    expect(rep.cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
    expect(rep.cards.get(key(['e4', 'c5']))!.stop).toBe('depth');
  });

  it('book first: no advantage stop while ECO theory continues after your move', () => {
    // With the vendored ECO data, lines go on after 1.e4 e5 2.Nf3: the same numbers do not stop it.
    const data = fixtureData(advantageLines, BAND_META);
    expect(eco.nodes.get(key(['e4', 'e5', 'Nf3']))!.edges.length).toBeGreaterThan(0);
    const inBook = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
    expect(inBook.cards.get(key(['e4', 'e5']))!.stop).toBeUndefined();
    expect(inBook.cards.has(key(['e4', 'e5', 'Nf3', 'Nc6']))).toBe(true);
    for (const card of inBook.cards.values()) expect(card.stop).toBeUndefined();

    // An ECO graph whose only line ends at 2.Nf3: no theory after it, the line stops.
    const line = (sans: string[]): EcoLine => ({ eco: 'X00', name: 'Line A', pgn: sans.join(' '), sans, source: { file: 'x.tsv', line: 2 } });
    const endsThere = buildEcoGraph([line(['e4', 'e5', 'Nf3'])]);
    if (!endsThere.ok) throw new Error(JSON.stringify(endsThere.error));
    const outOfBook = buildRepertoire(data, endsThere.value, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
    expect(outOfBook.cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
  });

  it('counts the games of every move order into a position, not only the ones in your tree', () => {
    // 1.d4 Nf6 2.c4 (in your tree: 100 games, 50 points) and 1.c4 Nf6 2.d4 (not in it: 1,000 games,
    // 800 points) reach one position; its one reply 2…e6 is followed by +100 cp (ply 4).
    const data = fixtureData(
      [
        { line: [], san: 'd4', games: 1000 },
        { line: [], san: 'c4', games: 1000 },
        { line: ['d4'], san: 'Nf6', games: 1000 },
        { line: ['c4'], san: 'Nf6', games: 1000 },
        { line: ['d4', 'Nf6'], san: 'c4', games: 100, white: 50, black: 50 },
        { line: ['c4', 'Nf6'], san: 'd4', games: 1000, white: 800, black: 200 },
        { line: ['d4', 'Nf6', 'c4'], san: 'e6', games: 1000, cp: 100 },
      ],
      BAND_META,
    );
    const target = key(['d4', 'Nf6', 'c4']);
    const prior = expectedScore(model, { cp: 100, depth: 30 }, 'white', 4);
    // Your tree's move alone would give a blend below 0.6; with both move orders it is above.
    expect((model.m * prior + 50) / (model.m + 100)).toBeLessThan(0.6);
    expect((model.m * prior + 850) / (model.m + 1100)).toBeGreaterThanOrEqual(0.6);
    const rep = buildRepertoire(data, noBook, [pick(1, 'white', 'A40', "Queen's Pawn Game", ['d4'])], none,
      settings(100, 50, { advantageStop: 60 }));
    expect(rep.sides.white.parents.get(target)).toEqual([{ from: key(['d4', 'Nf6']), uci: 'c2c4', san: 'c4' }]);
    expect(rep.sides.white.reach.has(key(['c4']))).toBe(false);
    expect(rep.cards.get(key(['d4', 'Nf6']))!.stop).toBe('advantage');
    const estimate = practicalEstimate(data, model, 'white', target, 3, 1, settings(100, 50, { advantageStop: 60 }));
    expect(estimate).toMatchObject({ games: 1100, points: 850, stops: true });
  });

  it('a checkmate you deliver stops the line, whatever the games say', () => {
    const line = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'];
    const data = fixtureData(
      [
        { line: [], san: 'e4', games: 1000 },
        ...line.slice(1).map((san, i) => ({ line: line.slice(0, i + 1), san, games: 1000 })),
        { line, san: 'Qxf7#', games: 1000, black: 1000 },
      ],
      BAND_META,
    );
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 90 }));
    expect(rep.cards.get(key(line))).toMatchObject({ accepted: ['h5f7'], stop: 'advantage' });
    expect(rep.sides.white.reach.get(key([...line, 'Qxf7#']))).toBe(1);
    const off = buildRepertoire(data, eco, [kingsPawn], none, settings(100));
    expect(off.cards.get(key(line))!.stop).toBeUndefined();
  });

  it('a checkmate you deliver stops the line when no pinned model matches the bundle', () => {
    const line = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'];
    const entries = [
      { line: [], san: 'e4', games: 1000 },
      ...line.slice(1).map((san, i) => ({ line: line.slice(0, i + 1), san, games: 1000 })),
      { line, san: 'Qxf7#', games: 1000 },
    ];
    for (const meta of [[], [['rating_band', '1000-1200'], ['time_control', 'rapid']]] as const) {
      const data = fixtureData(entries, meta);
      const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
      expect(rep.cards.get(key(line))).toMatchObject({ accepted: ['h5f7'], stop: 'advantage' });
      for (const card of rep.cards.values()) if (card.key !== key(line)) expect(card.stop).toBeUndefined();
      expect(buildRepertoire(data, eco, [kingsPawn], none, settings(100)).cards.get(key(line))!.stop).toBeUndefined();
    }
  });

  it('a move into a position already in the tree takes the advantage stop judged there', () => {
    // 1.Nf3 e5 2.e4 (ply 3) and 1.Nf3 e6 2.e3 e5 3.e4 (ply 5) reach one position. It is judged at
    // ply 3 with its tree reach 0.5: the reply 2…a6 (1.5% of the replies, below 50% for you) is
    // then below the goal of 1 in 100; at reach 1 it would be covered and keep the line going.
    const data = fixtureData(
      [
        { line: [], san: 'Nf3', games: 1000 },
        { line: ['Nf3'], san: 'e5', games: 500 },
        { line: ['Nf3'], san: 'e6', games: 500 },
        { line: ['Nf3', 'e5'], san: 'e4', games: 500, white: 400, black: 100 },
        { line: ['Nf3', 'e6'], san: 'e3', games: 500 },
        { line: ['Nf3', 'e6', 'e3'], san: 'e5', games: 500 },
        { line: ['Nf3', 'e6', 'e3', 'e5'], san: 'e4', games: 500, white: 400, black: 100 },
        { line: ['Nf3', 'e5', 'e4'], san: 'Nc6', games: 985, cp: 300 },
        { line: ['Nf3', 'e5', 'e4'], san: 'a6', games: 15, cp: -300 },
      ],
      BAND_META,
    );
    const merged = key(['Nf3', 'e5', 'e4']);
    const s60 = settings(100, 50, { advantageStop: 60 });
    expect(practicalEstimate(data, model, 'white', merged, 3, 0.5, s60)).toMatchObject({ games: 1000, points: 800, refutedBy: [], stops: true });
    expect(practicalEstimate(data, model, 'white', merged, 3, 1, s60)).toMatchObject({ refutedBy: ['a7a6'], stops: false });
    const zukertort = pick(1, 'white', 'A04', 'Zukertort Opening', ['Nf3']);
    const rep = buildRepertoire(data, noBook, [zukertort], none, s60);
    expect(rep.sides.white.reach.get(merged)).toBe(0.5);
    expect(rep.cards.get(key(['Nf3', 'e5']))!.stop).toBe('advantage');
    expect(rep.cards.get(key(['Nf3', 'e6', 'e3', 'e5']))).toMatchObject({ ply: 4, accepted: ['e3e4'], stop: 'advantage' });
    expect(rep.sides.white.parents.get(merged)).toEqual([{ from: key(['Nf3', 'e5']), uci: 'e2e4', san: 'e4' }]);
    expect(rep.cards.has(key(['Nf3', 'e5', 'e4', 'Nc6']))).toBe(false);
  });

  it('rejects a depth outside 1–15 or that is not whole, and an advantage stop that is NaN', () => {
    const data = fixtureData(twoLines);
    for (const depth of [0, 16, 2.5, Number.NaN]) {
      expect(() => buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { depth }))).toThrow(RangeError);
    }
    expect(() => buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: Number.NaN }))).toThrow(
      RangeError,
    );
    for (const depth of [1, 15]) {
      expect(() => buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { depth }))).not.toThrow();
    }
  });

  it('builds the three picks from the committed bundle at the defaults and at depth 4', () => {
    const data = loadBundleData();
    const sicilianPick = pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);
    const queensPawn = pick(1, 'white', 'A40', "Queen's Pawn Game", ['d4']);
    const runs = {
      defaults: { depth: 12, advantageStop: 60 },
      'depth 4, advantage off': { depth: 4, advantageStop: 101 },
      'depth 4, advantage 60': { depth: 4, advantageStop: 60 },
      off: { depth: 15, advantageStop: 101 },
    };
    const measured: Record<string, Record<string, [cards: number, depth: number, advantage: number]>> = {};
    for (const [name, p] of [
      ['white 1.e4', kingsPawn],
      ['white 1.d4', queensPawn],
      ['black 1.e4 c5', sicilianPick],
    ] as const) {
      measured[name] = {};
      for (const [run, stops] of Object.entries(runs)) {
        const cards = [...buildRepertoire(data, eco, [p], none, settings(100, 50, stops)).cards.values()];
        measured[name][run] = [
          cards.length,
          cards.filter((c) => c.stop === 'depth').length,
          cards.filter((c) => c.stop === 'advantage').length,
        ];
        for (const card of cards) expect(Math.floor(card.ply / 2) + 1).toBeLessThanOrEqual(stops.depth);
      }
    }
    // [cards, with stop 'depth', with stop 'advantage'], on the rebuilt bundle (evaluation fix
    // e71c155) with the blended advantage stop (pinned model of run 47579777919). At 1 in 100 no
    // line reaches your 12th move. With the Lichess-curve stop before it: defaults 1.e4 [62, 0, 4],
    // 1.d4 [59, 0, 2], 1.e4 c5 [49, 0, 2]; depth 4, advantage 60: [39, 16, 2], [43, 12, 1], [38, 11, 2].
    // DIRECTIVES 1.6 (book first, all games into a position, no stop without a prior) changed 1.e4
    // defaults [62, 0, 9] → [65, 0, 8] and depth 4 [41, 14, 6] → [42, 14, 5], and 1.e4 c5 defaults
    // [46, 0, 3] → [46, 0, 2].
    expect(measured).toEqual({
      'white 1.e4': {
        defaults: [65, 0, 8],
        'depth 4, advantage off': [42, 19, 0],
        'depth 4, advantage 60': [42, 14, 5],
        off: [67, 0, 0],
      },
      'white 1.d4': {
        defaults: [59, 0, 2],
        'depth 4, advantage off': [43, 12, 0],
        'depth 4, advantage 60': [43, 11, 1],
        off: [59, 0, 0],
      },
      'black 1.e4 c5': {
        defaults: [46, 0, 2],
        'depth 4, advantage off': [38, 13, 0],
        'depth 4, advantage 60': [35, 10, 2],
        off: [49, 0, 0],
      },
    });
  });

  it('records the practical estimate of each advantage card from the committed bundle at the defaults', () => {
    const data = loadBundleData();
    const defaults = settings(100, 50, { depth: 12, advantageStop: 60 });
    const recorded: [pick: string, line: string, priorFrom: string, games: number, points: number, prior: number, expected: number][] = [];
    for (const [name, p] of [
      ['white 1.e4', kingsPawn],
      ['white 1.d4', pick(1, 'white', 'A40', "Queen's Pawn Game", ['d4'])],
      ['black 1.e4 c5', pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5'])],
    ] as const) {
      const rep = buildRepertoire(data, eco, [p], none, defaults);
      const tree = rep.sides[p.side];
      const plyOf = (k: PositionKey): number => (k === start ? 0 : plyOf(tree.parents.get(k)![0]!.from) + 1);
      for (const card of rep.cards.values()) {
        if (card.stop !== 'advantage') continue;
        const to = data.positions.get(card.key)!.moves.find((m) => m.uci === card.accepted[0])!.to;
        const est = practicalEstimate(data, model, p.side, to, plyOf(to), tree.reach.get(to)!, defaults);
        expect(est.stops).toBe(true);
        expect(est.refutedBy).toEqual([]);
        expect(est.expected).toBeCloseTo((model.m * est.prior! + est.points) / (model.m + est.games), 14);
        const line = [...card.path.map((m) => m.san), card.reason.san].join(' ');
        recorded.push([name, line, est.priorFrom, est.games, est.points, est.prior!, est.expected!]);
      }
    }
    // [pick, SAN line, priorFrom, games, points, prior, expected], measured 2026-12-05 (prior and
    // expected to 4 decimals), with the games of every move order into the position (DIRECTIVES 1.6).
    // Book first removed 1.e4 Nf6 2.e5 and 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nf6 4.Ng5 d5 5.exd5 Nxd5 6.Nxf7
    // (theory continues); the line after 6.Nxf7 now ends at 9.Bxd5. Counting every move order took
    // 1.e4 c5 2.Nf3 Nc6 3.Nc3 g6 4.Bc4 Bg7 5.d3 e6 below 0.6 (see the next test).
    const expected: typeof recorded = [
      ['white 1.e4', 'e4 e5 Nf3 Nc6 Bc4 f6 O-O', 'replies', 465, 281.5, 0.5693, 0.6013],
      ['white 1.e4', 'e4 e5 Nf3 Bc5 Nxe5 Qh4 d4', 'replies', 129, 90.5, 0.6344, 0.6803],
      ['white 1.e4', 'e4 e5 Nf3 Bc5 Nxe5 Qf6 d4', 'replies', 197, 129.5, 0.6715, 0.6606],
      ['white 1.e4', 'e4 d5 exd5 Qxd5 Nc3 Qe5+ Be2', 'replies', 2392, 1503.5, 0.5447, 0.6265],
      ['white 1.e4', 'e4 d5 exd5 Qxd5 Nc3 Qe6+ Be2', 'replies', 1979, 1190.5, 0.5846, 0.6011],
      ['white 1.e4', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 Qe7 Bxf7+', 'replies', 385, 248.5, 0.6072, 0.6403],
      ['white 1.e4', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+ Ke8 Bxd5', 'replies', 296, 245.5, 0.7962, 0.8238],
      ['white 1.e4', 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 Nc3 O-O d3 d6 Bg5 Bg4 Nd5', 'replies', 194, 134.5, 0.5736, 0.6651],
      ['white 1.d4', 'd4 d5 Bf4 Nc6 e3 e5 dxe5', 'replies', 146, 94, 0.5653, 0.621],
      ['white 1.d4', 'd4 d5 Bf4 Nc6 e3 Nf6 Nf3 Bf5 Bd3 Bxd3 Qxd3', 'own', 172, 110.5, 0.5372, 0.6153],
      ['black 1.e4 c5', 'e4 c5 Bc4 Nc6 Qf3 e6', 'replies', 308, 199, 0.5577, 0.6318],
      ['black 1.e4 c5', 'e4 c5 Bc4 Nc6 Qh5 e6', 'replies', 181, 125, 0.5875, 0.665],
    ];
    expect(recorded).toHaveLength(expected.length);
    recorded.forEach((row, i) => {
      const [name, line, from, games, points, prior, exp] = expected[i]!;
      expect(row.slice(0, 5)).toEqual([name, line, from, games, points]);
      expect(row[5]).toBeCloseTo(prior, 4);
      expect(row[6]).toBeCloseTo(exp, 4);
    });
  });

  it('real bundle: book first and all games into a position at the defaults (DIRECTIVES 1.6)', () => {
    const data = loadBundleData();
    const defaults = settings(100, 50, { depth: 12, advantageStop: 60 });
    const estimateIn = (rep: Repertoire, side: 'white' | 'black', sans: string[]) => {
      const tree = rep.sides[side];
      const k = key(sans);
      expect(tree.reach.has(k)).toBe(true);
      return practicalEstimate(data, model, side, k, sans.length, tree.reach.get(k)!, defaults);
    };

    // White 1.e4: the estimate alone would stop these two, but ECO theory continues after them.
    const white = buildRepertoire(data, eco, [kingsPawn], none, defaults);
    const nf6e5 = ['e4', 'Nf6', 'e5'];
    const nxf7 = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5', 'Nxf7'];
    for (const sans of [nf6e5, nxf7]) {
      expect(eco.nodes.get(key(sans))!.edges.length).toBeGreaterThan(0);
      expect(estimateIn(white, 'white', sans).stops).toBe(true);
      expect(white.cards.get(key(sans.slice(0, -1)))!.stop).toBeUndefined();
    }
    // Their most played replies now get cards.
    expect(white.cards.has(key([...nf6e5, 'Nd5']))).toBe(true);
    expect(white.cards.has(key([...nxf7, 'Kxf7']))).toBe(true);

    // Black 1.e4 c5: 45 games and 31 points by every move order into the position, below 0.6.
    const black = buildRepertoire(data, eco, [pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5'])], none, defaults);
    const g6e6 = ['e4', 'c5', 'Nf3', 'Nc6', 'Nc3', 'g6', 'Bc4', 'Bg7', 'd3', 'e6'];
    const est = estimateIn(black, 'black', g6e6);
    expect(est).toMatchObject({ priorFrom: 'own', games: 45, points: 31, refutedBy: [], stops: false });
    expect(est.expected).toBeCloseTo(0.5991, 4);
    expect(black.cards.get(key(g6e6.slice(0, -1)))!.stop).toBeUndefined();
  });

  it('real bundle: a card moving into a position first reached at an earlier ply agrees with its replies', () => {
    // White 1.e4 at 1 in 2000, depth 5: 1.e4 d5 2.exd5 Qxd5 3.Nc3 Qe6+ 4.Be2 Qc6 5.Bb5 (your 5th
    // move) reaches the position first reached at ply 7 by your 4th move, whose replies are followed.
    const data = loadBundleData();
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(2000, 50, { depth: 5 }));
    const tree = rep.sides.white;
    const followedFrom = new Set([...tree.parents.values()].flatMap((list) => list.map((p) => p.from)));
    const plyOf = (k: PositionKey): number => (k === start ? 0 : plyOf(tree.parents.get(k)![0]!.from) + 1);
    let transposed = 0;
    for (const card of rep.cards.values()) {
      const to = data.positions.get(card.key)!.moves.find((m) => m.uci === card.accepted[0])!.to;
      if (card.stop) expect(followedFrom.has(to)).toBe(false);
      if (followedFrom.has(to)) expect(card.stop).toBeUndefined();
      if (tree.reach.has(to) && plyOf(to) < card.ply + 1) {
        transposed++;
        expect(Math.floor(card.ply / 2) + 1).toBe(5);
        expect(followedFrom.has(to)).toBe(true);
        expect(card.stop).toBeUndefined();
      }
    }
    expect(transposed).toBeGreaterThanOrEqual(1);
  });
});

describe('playFromKey', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' as PositionKey;
  const CASTLE = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq -' as PositionKey;

  it('plays a move from a key: standard UCI, SAN and the key after it', () => {
    expect(playFromKey(START, 'e2e4')).toEqual({
      uci: 'e2e4',
      san: 'e4',
      to: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -',
    });
  });

  it('reads king-takes-rook castling as the standard king move', () => {
    expect(playFromKey(CASTLE, 'e1h1')).toEqual({ uci: 'e1g1', san: 'O-O', to: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R4RK1 b kq -' });
    expect(playFromKey(CASTLE, 'e1g1')?.uci).toBe('e1g1');
  });

  it('gives undefined for an illegal move or an invalid key', () => {
    expect(playFromKey(START, 'e2e5')).toBeUndefined();
    expect(playFromKey('not a key' as PositionKey, 'e2e4')).toBeUndefined();
  });
});

describe('coveredReplies', () => {
  // After 1.e4: five replies, 1000 games.
  const replies = fixtureData([
    { line: [], san: 'e4', games: 1000 },
    { line: ['e4'], san: 'c5', games: 600 },
    { line: ['e4'], san: 'e5', games: 300 },
    { line: ['e4'], san: 'e6', games: 60 },
    { line: ['e4'], san: 'd5', games: 30 },
    { line: ['e4'], san: 'a6', games: 10 },
  ]);
  const afterE4 = key(['e4']);

  it('keeps the replies whose reach (reach × games / total) is at least 1 / coverage', () => {
    // Reach 0.5, goal 1 in 100: 0.3, 0.15, 0.03, 0.015 are kept; 0.005 is not.
    expect(coveredReplies(replies, afterE4, 0.5, settings(100))).toEqual(new Set(['c7c5', 'e7e5', 'e7e6', 'd7d5']));
    // Exactly at the goal is kept: 1 × 10 / 1000 = 1 / 100.
    expect(coveredReplies(replies, afterE4, 1, settings(100)).has('a7a6')).toBe(true);
    expect(coveredReplies(replies, afterE4, 1, settings(20))).toEqual(new Set(['c7c5', 'e7e5', 'e7e6']));
  });

  it('keeps none below minGames, or for a position not in the data', () => {
    expect(coveredReplies(replies, afterE4, 1, settings(100, 1001)).size).toBe(0);
    expect(coveredReplies(replies, key(['d4']), 1, settings(100)).size).toBe(0);
  });

  it('matches the replies the repertoire follows from a position after your move', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'e5', games: 450 },
      { line: ['e4'], san: 'g5', games: 50 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 450 },
    ]);
    const rep = buildRepertoire(data, noBook, [kingsPawn], none, settings(10));
    const card = rep.cards.get(start)!;
    const followed = new Set(
      [...rep.sides.white.reach.keys()].flatMap((k) => rep.sides.white.parents.get(k)?.filter((p) => p.from === afterE4).map((p) => p.uci) ?? []),
    );
    expect(followed).toEqual(new Set(['c7c5', 'e7e5']));
    expect(coveredReplies(data, afterE4, card.reach, settings(10))).toEqual(followed);
  });
});

describe('pickRemovalSwitches (DIRECTIVES 1.17 §4.2)', () => {
  const sicilian = pick(1, 'black', 'B20', 'Sicilian Defense', ['e4', 'c5']);
  const french = pick(2, 'black', 'C00', 'French Defense', ['e4', 'e6']);
  const black = fixtureData([
    { line: [], san: 'e4', games: 1000 },
    { line: ['e4'], san: 'c5', games: 500 },
    { line: ['e4'], san: 'e6', games: 400 },
    { line: ['e4', 'c5'], san: 'Nf3', games: 500 },
    { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 500 },
    { line: ['e4', 'e6'], san: 'd4', games: 400 },
    { line: ['e4', 'e6', 'd4'], san: 'd5', games: 400 },
  ]);
  const afterE4 = key(['e4']);
  const afterNf3 = key(['e4', 'c5', 'Nf3']);
  const learned = (entries: [PositionKey, string, AcceptedEntry['source']][]) =>
    new Map(entries.map(([k, uci, source]): [PositionKey, AcceptedEntry] => [k, { key: k, moves: [uci], source }]));
  const applied = (accepted: ReadonlyMap<PositionKey, AcceptedEntry>, switches: ReadonlyMap<PositionKey, AcceptedEntry>) =>
    new Map([...accepted, ...switches]);

  it('a learned move that came from the removed pick switches to the remaining pick\'s move, and the old line drops', () => {
    const accepted = learned([[afterE4, 'c7c5', 'introduced'], [afterNf3, 'd7d6', 'introduced']]);
    const before = buildRepertoire(black, noBook, [sicilian, french], accepted, settings(100));
    // The learned 1…c5 beats the French line move while the Sicilian is there.
    expect(before.cards.get(afterE4)?.accepted).toEqual(['c7c5']);
    const switches = pickRemovalSwitches(sicilian, [french], accepted);
    expect(switches).toEqual(new Map([[afterE4, { key: afterE4, moves: ['e7e6'], source: 'introduced' }]]));
    const after = buildRepertoire(black, noBook, [french], applied(accepted, switches), settings(100));
    expect(after.cards.get(afterE4)?.accepted).toEqual(['e7e6']);
    expect(droppedCards(before, after)).toContain(afterNf3);
    // Without the switch the Sicilian tree would stay.
    expect(buildRepertoire(black, noBook, [french], accepted, settings(100)).cards.has(afterNf3)).toBe(true);
  });

  it('never touches your own choice (an edited entry)', () => {
    const accepted = learned([[afterE4, 'c7c5', 'edited']]);
    expect(pickRemovalSwitches(sicilian, [french], accepted)).toEqual(new Map());
  });

  it('leaves an entry where no remaining pick has a line move', () => {
    const accepted = learned([[afterE4, 'c7c5', 'introduced']]);
    expect(pickRemovalSwitches(sicilian, [], accepted)).toEqual(new Map());
    const queensPawn = pick(3, 'black', 'D00', "Queen's Pawn Game", ['d4', 'd5']);
    expect(pickRemovalSwitches(sicilian, [queensPawn], accepted)).toEqual(new Map());
    // A White pick is never a remaining pick for a Black entry.
    expect(pickRemovalSwitches(sicilian, [kingsPawn], accepted)).toEqual(new Map());
  });

  it('leaves an entry whose move is not the removed pick\'s line move', () => {
    // Removing the French while 1…c5 was learned from the Sicilian.
    const accepted = learned([[afterE4, 'c7c5', 'introduced']]);
    expect(pickRemovalSwitches(french, [sicilian], accepted)).toEqual(new Map());
  });

  it('changes no entry when the removed pick has no learned cards', () => {
    expect(pickRemovalSwitches(sicilian, [french], new Map())).toEqual(new Map());
  });

  it('White picks that share 1.e4: only the move where the lines part switches', () => {
    const scotch = pick(2, 'white', 'C45', 'Scotch Game', ['e4', 'e5', 'Nf3', 'Nc6', 'd4']);
    const beforeBc4 = key(['e4', 'e5', 'Nf3', 'Nc6']);
    const afterE5 = key(['e4', 'e5']);
    const accepted = learned([
      [start, 'e2e4', 'introduced'],
      [afterE5, 'g1f3', 'introduced'],
      [beforeBc4, 'f1c4', 'introduced'],
    ]);
    expect(pickRemovalSwitches(italian, [scotch], accepted)).toEqual(
      new Map([[beforeBc4, { key: beforeBc4, moves: ['d2d4'], source: 'introduced' }]]),
    );
  });
});
