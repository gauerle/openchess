import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Chess, normalizeMove } from 'chessops/chess';
import { parseUci } from 'chessops/util';
import {
  buildEcoGraph,
  buildRepertoire,
  ecoNameAt,
  keyAfterMoves,
  positionKey,
  splitLessons,
  type AcceptedEntry,
  type Card,
  type EcoGraph,
  type EcoLine,
  type Lesson,
  type OpeningData,
  type Pick,
  type PositionKey,
  type Repertoire,
  type RepertoireSettings,
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';
import { BAND_META, fixtureData, type FixtureEntry } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

/** minGames 50, with the depth and advantage stops off unless a test sets them. */
const settings = (coverage: number, stops: Partial<RepertoireSettings> = {}): RepertoireSettings => ({
  coverage,
  minGames: 50,
  depth: 15,
  advantageStop: 101,
  ...stops,
});

function pick(id: number, side: Pick['side'], sans: string[]): Pick {
  return { id, side, eco: 'X00', name: `Line ${id}`, sans };
}

function ecoLine(name: string, sans: string[]): EcoLine {
  return { eco: 'X00', name, pgn: sans.join(' '), sans, source: { file: 'x.tsv', line: 2 } };
}

function graph(lines: EcoLine[]): EcoGraph {
  const built = buildEcoGraph(lines);
  if (!built.ok) throw new Error(JSON.stringify(built.error));
  return built.value;
}

/** Each move of `sans` played in 1,000 games, so every position on the line has reach 1. */
function singleLine(sans: string[]): FixtureEntry[] {
  return sans.map((san, i) => ({ line: sans.slice(0, i), san, games: 1000 }));
}

/** A name lookup that knows only the given positions. */
function names(entries: [PositionKey, string][] = []): (k: PositionKey) => string | undefined {
  const map = new Map(entries);
  return (k) => map.get(k);
}

const start = key([]);
const none = new Map<PositionKey, AcceptedEntry>();
const noNames = graph([]);
const kingsPawn = pick(1, 'white', ['e4']);

// Nine White moves and eight Black replies, one move at each position.
const nine = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'a4', 'a5', 'h3', 'h6', 'Re1'];
/** The position after `n` plies of `nine` (a White card when `n` is even). */
const k = (n: number) => key(nine.slice(0, n));

describe('splitLessons', () => {
  it('does not end a lesson at a named position', () => {
    const four = nine.slice(0, 7);
    const rep = buildRepertoire(fixtureData(singleLine(four)), noNames, [kingsPawn], none, settings(100));
    expect(rep.cards.size).toBe(4);
    // Names after 1.e4 and after 2.Nf3 (your moves) and at the card after 2…Nc6: the deepest is used.
    const nameAt = names([[k(1), 'Line A'], [k(3), 'Line B'], [k(4), 'Line C']]);
    expect(splitLessons(rep, nameAt, 6)).toEqual([
      { id: `white:${start}`, side: 'white', name: 'Line C', cards: [k(0), k(2), k(4), k(6)], reach: 1 },
    ]);
    // The name after the last card's move counts too.
    expect(splitLessons(rep, names([[k(3), 'Line B'], [k(7), 'Line D']]), 6)[0]!.name).toBe('Line D');
  });

  it('names a lesson without a name on it by its first card', () => {
    // An ECO line ends after 1.e4: the cards after it carry that name; the start card has ''.
    const eco = graph([ecoLine('Line A', ['e4'])]);
    const rep = buildRepertoire(fixtureData(singleLine(nine)), eco, [kingsPawn], none, settings(100));
    expect(splitLessons(rep, names(), 6).map((l) => l.name)).toEqual(['', 'Line A']);
    // '' from the lookup counts as no name.
    expect(splitLessons(rep, () => '', 6).map((l) => l.name)).toEqual(['', 'Line A']);
  });

  it('stops a lesson at lessonLength', () => {
    const rep = buildRepertoire(fixtureData(singleLine(nine)), noNames, [kingsPawn], none, settings(100));
    expect(rep.cards.size).toBe(9);
    expect(splitLessons(rep, names(), 6)).toEqual([
      { id: `white:${start}`, side: 'white', name: '', cards: [k(0), k(2), k(4), k(6), k(8), k(10)], reach: 1 },
      { id: `white:${k(12)}`, side: 'white', name: '', cards: [k(12), k(14), k(16)], reach: 1 },
    ]);
    expect(splitLessons(rep, names(), 4).map((l) => l.cards)).toEqual([
      [k(0), k(2), k(4), k(6)],
      [k(8), k(10), k(12), k(14)],
      [k(16)],
    ]);
    expect(splitLessons(rep, names(), 1).map((l) => l.cards)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16].map((n) => [k(n)]));
    expect(splitLessons(rep, names(), 12).map((l) => l.cards.length)).toEqual([9]);
  });

  it('rejects a lessonLength that is not a whole number from 1 to 12', () => {
    const rep = buildRepertoire(fixtureData(singleLine(nine)), noNames, [kingsPawn], none, settings(100));
    for (const bad of [0, 13, 2.5, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => splitLessons(rep, names(), bad)).toThrow(RangeError);
    }
  });

  it('stops a lesson where no reply is above the goal', () => {
    const line = ['e4', 'e5', 'Nf3'];
    const data = fixtureData([
      ...singleLine(line),
      { line, san: 'Nc6', games: 400 },
      { line, san: 'd6', games: 300 },
      { line, san: 'Nf6', games: 300 },
      { line: [...line, 'Nc6'], san: 'Bc4', games: 400 },
      { line: [...line, 'd6'], san: 'd4', games: 300 },
      { line: [...line, 'Nf6'], san: 'Nc3', games: 300 },
      { line: [...line, 'Nc6', 'Bc4'], san: 'Bc5', games: 400 },
      { line: [...line, 'Nc6', 'Bc4', 'Bc5'], san: 'c3', games: 400 },
    ]);

    // Goal 1 in 2: every reply to 2.Nf3 (0.4, 0.3, 0.3) is below it, so the lesson ends after 2.Nf3.
    const narrow = buildRepertoire(data, noNames, [kingsPawn], none, settings(2));
    expect(splitLessons(narrow, names(), 6).map((l) => l.cards)).toEqual([[start, key(['e4', 'e5'])]]);

    // Goal 1 in 4: all three replies are kept; the lesson follows the most reached one (2…Nc6).
    const wide = buildRepertoire(data, noNames, [kingsPawn], none, settings(4));
    expect(splitLessons(wide, names(), 6)).toEqual([
      { id: `white:${start}`, side: 'white', name: '', reach: 1,
        cards: [start, key(['e4', 'e5']), key([...line, 'Nc6']), key([...line, 'Nc6', 'Bc4', 'Bc5'])] },
      { id: `white:${key([...line, 'Nf6'])}`, side: 'white', name: '', reach: 0.3, cards: [key([...line, 'Nf6'])] },
      { id: `white:${key([...line, 'd6'])}`, side: 'white', name: '', reach: 0.3, cards: [key([...line, 'd6'])] },
    ].sort((a, b) => b.reach - a.reach || (a.id < b.id ? -1 : 1)));
  });

  it('stops a lesson at a card whose move stops the line', () => {
    // Your 1,000 games with 2.Nf3 score 700 points and the one reply 2…Nc6 leaves +3.0 for White:
    // at advantage stop 60 no reply is followed after 2.Nf3.
    const data = fixtureData(
      singleLine(nine).map((e, i) => (i === 2 ? { ...e, white: 700, black: 300 } : i === 3 ? { ...e, cp: 300 } : e)),
      BAND_META,
    );
    const advantage = buildRepertoire(data, noNames, [kingsPawn], none, settings(100, { advantageStop: 60 }));
    expect(advantage.cards.get(k(2))!.stop).toBe('advantage');
    expect(splitLessons(advantage, names(), 6).map((l) => l.cards)).toEqual([[k(0), k(2)]]);

    const depth = buildRepertoire(data, noNames, [kingsPawn], none, settings(100, { depth: 3 }));
    expect(depth.cards.get(k(4))!.stop).toBe('depth');
    expect(splitLessons(depth, names(), 6).map((l) => l.cards)).toEqual([[k(0), k(2), k(4)]]);
  });

  it('follows the smaller reply uci between two equally reached followers', () => {
    // After 1.e4, 1…c5 and 1…Nf6 in 500 games each. By uci c7c5 comes first; by key the position
    // after 1…Nf6 ('rnbqkb1r/…') sorts before the one after 1…c5 ('rnbqkbnr/…').
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'Nf6', games: 500 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'Nf6'], san: 'e5', games: 500 },
    ]);
    const rep = buildRepertoire(data, noNames, [kingsPawn], none, settings(100));
    expect(key(['e4', 'Nf6']) < key(['e4', 'c5'])).toBe(true);
    expect(splitLessons(rep, names(), 6)).toEqual([
      { id: `white:${start}`, side: 'white', name: '', reach: 1, cards: [start, key(['e4', 'c5'])] },
      { id: `white:${key(['e4', 'Nf6'])}`, side: 'white', name: '', reach: 0.5, cards: [key(['e4', 'Nf6'])] },
    ]);
  });

  it('never lists a lesson before the lesson it grows from', () => {
    // 1.d4 Nf6 (0.6) 2.c4 e6 (0.3) and 1.d4 e6 (0.4) 2.c4 Nf6 (0.4) reach one position, 0.7 in all.
    // Its card is on the path through 1…e6 (0.4 > 0.3), so its lesson grows from the 1…e6 card.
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
      { line: ['d4', 'Nf6', 'c4', 'g6'], san: 'Nc3', games: 300 },
    ]);
    const rep = buildRepertoire(data, noNames, [pick(1, 'white', ['d4'])], none, settings(100));
    const both = key(['d4', 'Nf6', 'c4', 'e6']);
    expect(rep.cards.get(both)).toMatchObject({ reach: 0.7, path: [{ san: 'd4' }, { san: 'e6' }, { san: 'c4' }, { san: 'Nf6' }] });

    // One card per lesson: by reach alone the 0.7 lesson would come second, before its 0.4 parent.
    const lessons = splitLessons(rep, names(), 1);
    expect(lessons.map((l) => [l.cards[0], l.reach])).toEqual([
      [start, 1],
      [key(['d4', 'Nf6']), 0.6],
      [key(['d4', 'e6']), 0.4],
      [both, 0.7],
      [key(['d4', 'Nf6', 'c4', 'g6']), 0.3],
    ]);
  });

  it('lists lessons held back for one lesson by reach, each followed by its own held lessons', () => {
    // Cards: start; P after 1.e4 e5; A after 2.Nf3 Nc6 and B after 2.Nf3 d6, both growing from P;
    // C after 3.Bc4 Bc5 and D after 3.Bc4 Nf6, both growing from A; and the card after 1.e4 c5.
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 500 },
      { line: ['e4'], san: 'e5', games: 500 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 500 },
      { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 250 },
      { line: ['e4', 'e5', 'Nf3'], san: 'd6', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'd6'], san: 'd4', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Bc5', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], san: 'Nf6', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], san: 'c3', games: 250 },
      { line: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'], san: 'd3', games: 250 },
    ]);
    const built = buildRepertoire(data, noNames, [kingsPawn], none, settings(100));
    const [sicilian, p, a, b, c, d] = [['e4', 'c5'], ['e4', 'e5'], ['e4', 'e5', 'Nf3', 'Nc6'], ['e4', 'e5', 'Nf3', 'd6'],
      ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']].map(key);
    // Reach set by hand (transpositions can raise a deeper card's reach above its parent's): by
    // reach alone A, C, B and D would all come before P; C comes before A's sibling B, D after it.
    const reach = new Map([[start, 1], [sicilian!, 0.5], [a!, 0.4], [c!, 0.35], [b!, 0.3], [d!, 0.25], [p!, 0.2]]);
    expect(new Set(built.cards.keys())).toEqual(new Set(reach.keys()));
    const rep: Repertoire = {
      ...built,
      cards: new Map([...built.cards].map(([k, card]) => [k, { ...card, reach: reach.get(k)! }])),
    };

    // P's held lessons A and B by reach, each followed by its own held lessons: C and D by reach
    // right after A (D waits too: A is still held when D's turn comes).
    expect(splitLessons(rep, names(), 1).map((l) => l.cards[0])).toEqual([start, sicilian, p, a, c, d, b]);
  });

  it('gives each side its own lessons, and Black lessons start after White\'s first move', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 600 },
      { line: [], san: 'd4', games: 400 },
      { line: ['e4'], san: 'c5', games: 600 },
      { line: ['d4'], san: 'Nf6', games: 400 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 600 },
      { line: ['d4', 'Nf6'], san: 'c4', games: 400 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 600 },
      { line: ['d4', 'Nf6', 'c4'], san: 'e6', games: 400 },
      { line: ['e4', 'c5', 'Nf3', 'd6'], san: 'd4', games: 600 },
    ]);
    const picks = [pick(1, 'black', ['e4', 'c5']), pick(2, 'black', ['d4', 'Nf6']), pick(3, 'white', ['e4'])];
    const rep = buildRepertoire(data, noNames, picks, none, settings(100));
    expect(splitLessons(rep, names(), 6)).toEqual([
      { id: `white:${start}`, side: 'white', name: '', reach: 1, cards: [start, key(['e4', 'c5']), key(['e4', 'c5', 'Nf3', 'd6'])] },
      { id: `black:${key(['e4'])}`, side: 'black', name: '', reach: 0.6, cards: [key(['e4']), key(['e4', 'c5', 'Nf3'])] },
      { id: `black:${key(['d4'])}`, side: 'black', name: '', reach: 0.4, cards: [key(['d4']), key(['d4', 'Nf6', 'c4'])] },
    ]);
  });

  it('makes side branches their own lessons, ordered by reach', () => {
    const data = fixtureData([
      { line: [], san: 'e4', games: 1000 },
      { line: ['e4'], san: 'c5', games: 800 },
      { line: ['e4'], san: 'e5', games: 200 },
      { line: ['e4', 'c5'], san: 'Nf3', games: 800 },
      { line: ['e4', 'e5'], san: 'Nf3', games: 200 },
      { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 500 },
      { line: ['e4', 'c5', 'Nf3'], san: 'Nc6', games: 300 },
      { line: ['e4', 'c5', 'Nf3', 'd6'], san: 'd4', games: 500 },
      { line: ['e4', 'c5', 'Nf3', 'Nc6'], san: 'd4', games: 300 },
    ]);
    const rep = buildRepertoire(data, noNames, [kingsPawn], none, settings(100));
    const lessons = splitLessons(rep, names(), 6);
    // The 2…Nc6 branch (0.3) is deeper than the 1…e5 branch (0.2) but more often reached.
    expect(lessons.map((l) => [l.cards, l.reach])).toEqual([
      [[start, key(['e4', 'c5']), key(['e4', 'c5', 'Nf3', 'd6'])], 1],
      [[key(['e4', 'c5', 'Nf3', 'Nc6'])], 0.3],
      [[key(['e4', 'e5'])], 0.2],
    ]);
    expect(lessons[1]!.id).toBe(`white:${key(['e4', 'c5', 'Nf3', 'Nc6'])}`);
  });

  it('has no lessons without cards', () => {
    const rep = buildRepertoire(fixtureData(singleLine(nine)), noNames, [], none, settings(100));
    expect(splitLessons(rep, names(), 6)).toEqual([]);
  });
});

// Real bundle (§14): White 1.e4 and 1.d4, and a Black Sicilian (1.e4 c5).
const realPicks: Pick[] = [
  { id: 1, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] },
  { id: 1, side: 'white', eco: 'A40', name: "Queen's Pawn Game", sans: ['d4'] },
  { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
];

let data: OpeningData;
let ecoName: (k: PositionKey) => string | undefined;
let eco: EcoGraph;
beforeAll(() => {
  data = loadBundleData();
  eco = graph(loadVendoredEco());
  ecoName = ecoNameAt(eco);
});

/** The position after the card's first accepted move. */
function after(card: Card): PositionKey {
  const pos = Chess.default();
  for (const uci of [...card.path.map((m) => m.uci), card.accepted[0]!]) pos.play(normalizeMove(pos, parseUci(uci)!));
  return positionKey(pos);
}

/**
 * Each card's child cards: the cards whose path runs through it, its first accepted move and one
 * reply (on a path, each of your positions is a card and the move played there is its first).
 */
function childCards(rep: Repertoire): Map<PositionKey, Card[]> {
  const children = new Map<PositionKey, Card[]>();
  for (const card of rep.cards.values()) {
    if (card.ply < 2) continue;
    const parent = rep.cards.get(key(card.path.slice(0, card.ply - 2).map((m) => m.san)));
    if (!parent || parent.side !== card.side) continue;
    expect(card.path[parent.ply]!.uci).toBe(parent.accepted[0]);
    (children.get(parent.key) ?? children.set(parent.key, []).get(parent.key)!).push(card);
  }
  return children;
}

const byReachThenId = (a: Lesson, b: Lesson) => b.reach - a.reach || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function checkLessons(rep: Repertoire, lessons: Lesson[], lessonLength: number): void {
  // Every card is in exactly one lesson.
  const seen = lessons.flatMap((l) => l.cards);
  expect(new Set(seen).size).toBe(seen.length);
  expect(new Set(seen)).toEqual(new Set(rep.cards.keys()));

  const children = childCards(rep);
  const lessonOf = new Map(lessons.flatMap((l, i) => l.cards.map((c) => [c, i] as const)));
  const parentCard = new Map([...children].flatMap(([p, cs]) => cs.map((c) => [c.key, p] as const)));
  /** Indexes of the lessons a lesson grows from, through the parent cards of their first cards. */
  const ancestors = (i: number): number[] => {
    const found: number[] = [];
    for (let p = parentCard.get(lessons[i]!.cards[0]!); p !== undefined; ) {
      const at = lessonOf.get(p)!;
      found.push(at);
      p = parentCard.get(lessons[at]!.cards[0]!);
    }
    return found;
  };
  // A lesson is held back when, by reach and id, it would come before a lesson it grows from: its
  // parent lesson, or a lesson its parent lesson waits for.
  const sorted = [...lessons].sort(byReachThenId);
  const sortedAt = new Map(sorted.map((l, i) => [l.id, i]));
  const heldBack = (i: number): boolean =>
    ancestors(i).some((a) => sortedAt.get(lessons[a]!.id)! > sortedAt.get(lessons[i]!.id)!);

  // A card whose move stops the line has no child card.
  for (const card of rep.cards.values()) if (card.stop) expect(children.get(card.key)).toBeUndefined();

  lessons.forEach((lesson, i) => {
    const cards = lesson.cards.map((c) => rep.cards.get(c)!);
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards.length).toBeLessThanOrEqual(lessonLength);
    expect(lesson.id).toBe(`${lesson.side}:${lesson.cards[0]}`);
    expect(lesson.reach).toBe(cards[0]!.reach);
    for (const card of cards) expect(card.side).toBe(lesson.side);

    // Each next card is the previous card's most reached child; ties: the smaller reply uci.
    for (let j = 1; j < cards.length; j++) {
      const [a, b] = [cards[j - 1]!, cards[j]!];
      const best = [...children.get(a.key)!].sort(
        (x, y) => y.reach - x.reach || (x.path.at(-1)!.uci < y.path.at(-1)!.uci ? -1 : 1),
      )[0]!;
      expect(b.key).toBe(best.key);
    }
    // A lesson shorter than lessonLength ends at a card with no child card.
    if (cards.length < lessonLength) expect(children.get(cards.at(-1)!.key)).toBeUndefined();

    // Name: the deepest name on the lesson's positions, else the first card's name.
    const met = cards.flatMap((c) => [ecoName(c.key), ecoName(after(c))]).filter((n) => n !== undefined);
    expect(lesson.name).toBe(met.at(-1) ?? cards[0]!.name);

    // The lesson holding the first card's parent card comes earlier.
    const parent = parentCard.get(lesson.cards[0]!);
    if (parent !== undefined) expect(lessonOf.get(parent)!).toBeLessThan(i);
    // Otherwise the order is reach descending, then id: a lesson listed right after one it would
    // sort before was held back, or comes right after one that was.
    const prev = lessons[i - 1];
    if (prev && byReachThenId(prev, lesson) > 0) expect(heldBack(i) || heldBack(i - 1)).toBe(true);
    // A held lesson comes after its parent lesson with only held lessons growing from that parent
    // lesson between them.
    if (heldBack(i)) {
      const from = lessonOf.get(parent!)!;
      for (let j = from + 1; j < i; j++) {
        expect(heldBack(j)).toBe(true);
        expect(ancestors(j)).toContain(from);
      }
    }
  });
}

describe('splitLessons on the committed bundle', () => {
  it('puts every card in one lesson of at most lessonLength cards along the most reached line', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...realPicks),
        fc.record({
          coverage: fc.integer({ min: 20, max: 500 }),
          minGames: fc.constant(50),
          depth: fc.integer({ min: 1, max: 15 }),
          advantageStop: fc.oneof(fc.integer({ min: 55, max: 90 }), fc.constant(101)),
        }),
        fc.integer({ min: 1, max: 12 }),
        (p, s, lessonLength) => {
          const rep = buildRepertoire(data, eco, [p], none, s);
          checkLessons(rep, splitLessons(rep, ecoName, lessonLength), lessonLength);
        },
      ),
      { numRuns: 20 },
    );
  });

  it('records lesson counts and sizes at the defaults', () => {
    const measure = (p: Pick) => {
      const rep = buildRepertoire(data, eco, [p], none, { coverage: 100, minGames: 50, depth: 12, advantageStop: 60 });
      const lessons = splitLessons(rep, ecoName, 6);
      const sizes = [0, 0, 0, 0, 0, 0];
      for (const l of lessons) sizes[l.cards.length - 1]!++;
      return { cards: rep.cards.size, lessons: lessons.length, sizes };
    };
    // Measured 2026-12-05 on the rebuilt bundle (evaluation fix e71c155) with the blended advantage
    // stop (run 47579777919); sizes[i] = lessons of i + 1 cards. Before the blend: 1.e4 62 cards,
    // 32 lessons [15, 10, 4, 1, 1, 1]; 1.d4 unchanged; 1.e4 c5 49 cards, 25 lessons [12, 6, 5, 1, 0, 1].
    // At length 6 every one-card lesson ends at a card with no child card: its replies are all
    // below the goal, or its move stops the line.
    // DIRECTIVES 1.6 (book first, all games into a position, no stop without a prior): 1.e4 62 cards,
    // 33 lessons [17, 9, 4, 1, 1, 1] → 65 cards, 34 lessons; 1.d4 and 1.e4 c5 unchanged.
    expect(measure(realPicks[0]!)).toEqual({ cards: 65, lessons: 34, sizes: [16, 11, 4, 1, 1, 1] });
    expect(measure(realPicks[1]!)).toEqual({ cards: 59, lessons: 34, sizes: [18, 11, 3, 1, 0, 1] });
    expect(measure(realPicks[2]!)).toEqual({ cards: 46, lessons: 24, sizes: [12, 6, 4, 1, 0, 1] });
  });
});
