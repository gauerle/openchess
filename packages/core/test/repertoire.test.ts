import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildEcoGraph,
  buildRepertoire,
  keyAfterMoves,
  type AcceptedEntry,
  type EcoGraph,
  type Pick,
  type PositionKey,
  type RepertoireSettings,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';
import { fixtureData } from './opening-fixture';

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
const settings = (coverage: number, minGames = 50): RepertoireSettings => ({ coverage, minGames });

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

  it('gives a card the move of the pick with its bundle numbers', () => {
    const rep = buildRepertoire(e4Replies, eco, [kingsPawn], none, settings(5));
    expect(rep.cards.get(start)).toEqual({
      key: start,
      side: 'white',
      accepted: ['e2e4'],
      reason: { uci: 'e2e4', san: 'e4', games: 1000, share: 1, evaluation: { cp: 30, depth: 30 }, rule: 'pick' },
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
    expect(rep.conflicts).toEqual([{ pickId: 2, key: atNc6, keptPickId: 1 }]);
    expect(rep.cards.has(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']))).toBe(true);
    expect(rep.cards.has(key(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']))).toBe(false);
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
    expect(new Set(both.cards.keys()).size).toBe(both.cards.size);
    for (const card of both.cards.values()) expect(card.pickId).toBe(1);
    expect(both.conflicts).toEqual([{ pickId: 2, key: key(['e4', 'e5', 'Nf3', 'Nc6']), keptPickId: 1 }]);
    expect(both.cards.get(key(['e4', 'e5']))!.reason).toMatchObject({ san: 'Nf3', rule: 'pick' });

    // Italian and Alapin share 1.e4: one card at the start, and both continuations below it.
    const withAlapin = buildRepertoire(data, eco, [italian, alapin], none, settings(100));
    expect(withAlapin.conflicts).toEqual([]);
    expect(withAlapin.cards.get(start)!.accepted).toEqual(['e2e4']);
    expect(withAlapin.cards.get(key(['e4', 'e5']))!.reason).toMatchObject({ san: 'Nf3', rule: 'pick' });
    expect(withAlapin.cards.get(key(['e4', 'c5']))!.reason).toMatchObject({ san: 'c3', rule: 'pick' });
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

  it('makes a card from a picked move where the bundle has no moves', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'e5', games: 1000 },
    ]);
    const rep = buildRepertoire(data, eco, [italian], none, settings(100));
    expect([...rep.cards.keys()]).toEqual([start, key(['e4', 'e5'])]);
    expect(rep.cards.get(key(['e4', 'e5']))!.reason).toEqual({ uci: 'g1f3', san: 'Nf3', games: 0, share: 0, rule: 'pick' });
    expect(rep.sides.white.reach.get(key(['e4', 'e5', 'Nf3']))).toBe(1);
  });

  it('builds White after 1.e4 at 1 in 100 from the committed bundle', () => {
    const data = loadBundleData();
    const t0 = performance.now();
    const rep = buildRepertoire(data, eco, [kingsPawn], none, settings(100));
    const ms = performance.now() - t0;
    console.info(`repertoire for 1.e4 at 1 in 100: ${rep.cards.size} cards in ${ms.toFixed(1)} ms`);
    // 64 = the start card (1.e4, from the pick) + 63 Practical cards; the F3 prototype reported 63.
    expect(rep.cards.size).toBe(64);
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
