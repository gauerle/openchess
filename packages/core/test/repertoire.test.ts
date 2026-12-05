import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildEcoGraph,
  buildRepertoire,
  keyAfterMoves,
  winPercent,
  type AcceptedEntry,
  type Card,
  type EcoGraph,
  type EcoLine,
  type Pick,
  type PositionKey,
  type Repertoire,
  type RepertoireSettings,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';
import { fixtureData, type FixtureEntry } from './opening-fixture';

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
beforeAll(() => {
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

/** `twoLines` with an evaluation (White's view) on the position after the move `san` played after `line`. */
function withEvaluation(line: string[], san: string, cp: number): FixtureEntry[] {
  return twoLines.map((e) => (e.line.join(' ') === line.join(' ') && e.san === san ? { ...e, cp } : e));
}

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

  it('a line stops after a move that reaches the advantage', () => {
    // After 1.e4 e5 2.Nf3: +200 cp, 67.6% for White.
    const data = fixtureData(withEvaluation(['e4', 'e5'], 'Nf3', 200));
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 60 }));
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

    // 67.6% is below a stop at 70%: the line goes on.
    const higher = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 70 }));
    expect(higher.cards.size).toBe(7);
    for (const card of higher.cards.values()) expect(card.stop).toBeUndefined();
  });

  it('the advantage is measured for your side', () => {
    // +200 cp after 1.e4 e5 is 67.6% for White and 32.4% for Black: Black's line goes on.
    const plus = fixtureData(withEvaluation(['e4'], 'e5', 200));
    const e5 = pick(1, 'black', 'C20', "King's Pawn Game", ['e4', 'e5']);
    const goesOn = buildRepertoire(plus, eco, [e5], none, settings(100, 50, { advantageStop: 60 }));
    expect([...goesOn.cards.keys()]).toEqual([key(['e4']), key(['e4', 'e5', 'Nf3']), key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'])]);
    for (const card of goesOn.cards.values()) expect(card.stop).toBeUndefined();

    // −200 cp is 67.6% for Black: the line stops after 1…e5.
    const minus = fixtureData(withEvaluation(['e4'], 'e5', -200));
    const stops = buildRepertoire(minus, eco, [e5], none, settings(100, 50, { advantageStop: 60 }));
    expect([...stops.cards.keys()]).toEqual([key(['e4'])]);
    expect(stops.cards.get(key(['e4']))!.stop).toBe('advantage');
    expect(stops.sides.black.reach.get(key(['e4', 'e5']))).toBe(1);
  });

  it('a position with no evaluation never stops a line', () => {
    // Only the position after 1.e4 c5 2.Nf3 is evaluated: 0 cp, 50% for White. A stop at 50%
    // applies there and nowhere else.
    const data = fixtureData(withEvaluation(['e4', 'c5'], 'Nf3', 0));
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 50 }));
    expect([...rep.cards.keys()]).toEqual([
      start,
      key(['e4', 'e5']),
      key(['e4', 'c5']),
      key(['e4', 'e5', 'Nf3', 'Nc6']),
      key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']),
    ]);
    expect(rep.cards.get(key(['e4', 'c5']))!.stop).toBe('advantage');
    expect([...rep.cards.values()].filter((c) => c.stop)).toHaveLength(1);

    const unevaluated = buildRepertoire(fixtureData(twoLines), eco, [kingsPawn], none, settings(100, 50, { advantageStop: 55 }));
    expect(unevaluated).toEqual(buildRepertoire(fixtureData(twoLines), eco, [kingsPawn], none, settings(100)));
  });

  it('the advantage wins when both stops apply', () => {
    const data = fixtureData(withEvaluation(['e4', 'e5'], 'Nf3', 200));
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { depth: 2, advantageStop: 60 }));
    expect(rep.cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
    expect(rep.cards.get(key(['e4', 'c5']))!.stop).toBe('depth');
  });

  it('a checkmate without a bundle evaluation stops the line', () => {
    const line = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'];
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      ...line.slice(1).map((san, i) => ({ line: line.slice(0, i + 1), san, games: 1000 })),
      { line, san: 'Qxf7#', games: 1000 },
    ]);
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100, 50, { advantageStop: 90 }));
    expect(rep.cards.get(key(line))).toMatchObject({ accepted: ['h5f7'], stop: 'advantage' });
    expect(rep.sides.white.reach.get(key([...line, 'Qxf7#']))).toBe(1);
    const off = buildRepertoire(data, eco, [kingsPawn], none, settings(100));
    expect(off.cards.get(key(line))!.stop).toBeUndefined();
  });

  it('a move into a position already in the tree takes the stop of that position', () => {
    // 1.Nf3 e5 2.e4 (ply 3) and 1.Nf3 e6 2.e3 e5 3.e4 (ply 5) reach one position.
    const data = fixtureData([
      { line: [], san: 'Nf3', games: 1000 },
      { line: ['Nf3'], san: 'e5', games: 500 },
      { line: ['Nf3'], san: 'e6', games: 500 },
      { line: ['Nf3', 'e5'], san: 'e4', games: 500 },
      { line: ['Nf3', 'e6'], san: 'e3', games: 500 },
      { line: ['Nf3', 'e6', 'e3'], san: 'e5', games: 500 },
      { line: ['Nf3', 'e6', 'e3', 'e5'], san: 'e4', games: 500 },
      { line: ['Nf3', 'e5', 'e4'], san: 'Nc6', games: 1000 },
      { line: ['Nf3', 'e5', 'e4', 'Nc6'], san: 'Bb5', games: 1000 },
    ]);
    const merged = key(['Nf3', 'e5', 'e4']);
    expect(key(['Nf3', 'e6', 'e3', 'e5', 'e4'])).toBe(merged);
    const zukertort = pick(1, 'white', 'A04', 'Zukertort Opening', ['Nf3']);
    const rep = buildRepertoire(data, eco, [zukertort], none, settings(100, 50, { depth: 3 }));
    // Your third move 3.e4 goes into the position your second move reached: its replies are followed.
    expect(rep.cards.get(key(['Nf3', 'e6', 'e3', 'e5']))).toMatchObject({ ply: 4, accepted: ['e3e4'] });
    expect(rep.cards.get(key(['Nf3', 'e6', 'e3', 'e5']))!.stop).toBeUndefined();
    expect(rep.cards.get(key(['Nf3', 'e5', 'e4', 'Nc6']))).toMatchObject({ ply: 4, stop: 'depth' });
  });

  it('a position exactly at the advantage stop stops the line, one just below does not', () => {
    const at = winPercent({ cp: 150, depth: 30 }, 'white');
    expect(winPercent({ cp: 149, depth: 30 }, 'white')).toBeLessThan(at);
    const build = (cp: number) =>
      buildRepertoire(fixtureData(withEvaluation(['e4', 'e5'], 'Nf3', cp)), eco, [kingsPawn], none, settings(100, 50, { advantageStop: at }));
    expect(build(150).cards.get(key(['e4', 'e5']))!.stop).toBe('advantage');
    expect(build(150).cards.has(key(['e4', 'e5', 'Nf3', 'Nc6']))).toBe(false);
    expect(build(149).cards.get(key(['e4', 'e5']))!.stop).toBeUndefined();
    expect(build(149).cards.has(key(['e4', 'e5', 'Nf3', 'Nc6']))).toBe(true);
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
    // e71c155). At 1 in 100 no line reaches your 12th move.
    expect(measured).toEqual({
      'white 1.e4': {
        defaults: [62, 0, 4],
        'depth 4, advantage off': [42, 19, 0],
        'depth 4, advantage 60': [39, 16, 2],
        off: [67, 0, 0],
      },
      'white 1.d4': {
        defaults: [59, 0, 2],
        'depth 4, advantage off': [43, 12, 0],
        'depth 4, advantage 60': [43, 12, 1],
        off: [59, 0, 0],
      },
      'black 1.e4 c5': {
        defaults: [49, 0, 2],
        'depth 4, advantage off': [38, 13, 0],
        'depth 4, advantage 60': [38, 11, 2],
        off: [49, 0, 0],
      },
    });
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
