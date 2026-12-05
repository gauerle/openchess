import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  buildEcoGraph,
  buildRepertoire,
  keyAfterMoves,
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
} from '../src/index';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';
import { fixtureData, type FixtureEntry } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

/** minGames 50, with the depth and advantage stops off (Task 5B reworks lessons for them). */
const noStops = { minGames: 50, depth: 15, advantageStop: 101 };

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
/** The White card after `n` plies of `nine`. */
const k = (n: number) => key(nine.slice(0, n));

describe('splitLessons', () => {
  it('stops a lesson at a named position', () => {
    const rep = buildRepertoire(fixtureData(singleLine(nine)), noNames, [kingsPawn], none, { coverage: 100, ...noStops });
    expect(rep.cards.size).toBe(9);

    // Named after your move (3.Bc4): the lesson ends with that move. Equal reach: ordered by id
    // ('r1bqk1nr/…' sorts before 'rnbqkbnr/…').
    const afterYourMove = splitLessons(rep, names([[k(5), 'Line A']]));
    expect(afterYourMove).toEqual([
      { id: `white:${k(6)}`, side: 'white', name: '', cards: [k(6), k(8), k(10), k(12), k(14), k(16)], reach: 1 },
      { id: `white:${start}`, side: 'white', name: 'Line A', cards: [k(0), k(2), k(4)], reach: 1 },
    ]);

    // Named after the reply that follows on the line (3…Bc5): the lesson ends before it, and the
    // next lesson starts at the named position and takes its name.
    const afterTheReply = splitLessons(rep, names([[k(6), 'Line B']]));
    expect(afterTheReply.map((l) => l.cards)).toEqual([
      [k(6), k(8), k(10), k(12), k(14), k(16)],
      [k(0), k(2), k(4)],
    ]);
    expect(afterTheReply.map((l) => l.name)).toEqual(['Line B', '']);
  });

  it('stops a lesson at six of your moves', () => {
    // An ECO line ends after 1.e4: every card after it carries that name, the start card has ''.
    const eco = graph([ecoLine('Line A', ['e4'])]);
    const rep = buildRepertoire(fixtureData(singleLine(nine)), eco, [kingsPawn], none, { coverage: 100, ...noStops });
    const lessons = splitLessons(rep, names());
    // Equal reach: ordered by id ('r1bq1rk1/…' sorts before 'rnbqkbnr/…').
    expect(lessons).toEqual([
      { id: `white:${k(12)}`, side: 'white', name: 'Line A', cards: [k(12), k(14), k(16)], reach: 1 },
      { id: `white:${start}`, side: 'white', name: '', cards: [k(0), k(2), k(4), k(6), k(8), k(10)], reach: 1 },
    ]);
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
    const narrow = buildRepertoire(data, noNames, [kingsPawn], none, { coverage: 2, ...noStops });
    expect(splitLessons(narrow, names()).map((l) => l.cards)).toEqual([[start, key(['e4', 'e5'])]]);

    // Goal 1 in 4: all three replies are kept; the lesson follows the most reached one (2…Nc6).
    const wide = buildRepertoire(data, noNames, [kingsPawn], none, { coverage: 4, ...noStops });
    expect(splitLessons(wide, names())).toEqual([
      { id: `white:${start}`, side: 'white', name: '', reach: 1,
        cards: [start, key(['e4', 'e5']), key([...line, 'Nc6']), key([...line, 'Nc6', 'Bc4', 'Bc5'])] },
      { id: `white:${key([...line, 'Nf6'])}`, side: 'white', name: '', reach: 0.3, cards: [key([...line, 'Nf6'])] },
      { id: `white:${key([...line, 'd6'])}`, side: 'white', name: '', reach: 0.3, cards: [key([...line, 'd6'])] },
    ].sort((a, b) => b.reach - a.reach || (a.id < b.id ? -1 : 1)));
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
    const rep = buildRepertoire(data, noNames, [kingsPawn], none, { coverage: 100, ...noStops });
    const lessons = splitLessons(rep, names());
    // The 2…Nc6 branch (0.3) is deeper than the 1…e5 branch (0.2) but more often reached.
    expect(lessons.map((l) => [l.cards, l.reach])).toEqual([
      [[start, key(['e4', 'c5']), key(['e4', 'c5', 'Nf3', 'd6'])], 1],
      [[key(['e4', 'c5', 'Nf3', 'Nc6'])], 0.3],
      [[key(['e4', 'e5'])], 0.2],
    ]);
    expect(lessons[1]!.id).toBe(`white:${key(['e4', 'c5', 'Nf3', 'Nc6'])}`);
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
    const rep = buildRepertoire(data, noNames, picks, none, { coverage: 100, ...noStops });
    expect(splitLessons(rep, names())).toEqual([
      { id: `white:${start}`, side: 'white', name: '', reach: 1, cards: [start, key(['e4', 'c5']), key(['e4', 'c5', 'Nf3', 'd6'])] },
      { id: `black:${key(['e4'])}`, side: 'black', name: '', reach: 0.6, cards: [key(['e4']), key(['e4', 'c5', 'Nf3'])] },
      { id: `black:${key(['d4'])}`, side: 'black', name: '', reach: 0.4, cards: [key(['d4']), key(['d4', 'Nf6', 'c4'])] },
    ]);
  });

  it('has no lessons without cards', () => {
    const rep = buildRepertoire(fixtureData(singleLine(nine)), noNames, [], none, { coverage: 100, ...noStops });
    expect(splitLessons(rep, names())).toEqual([]);
  });
});

// Real bundle (§14): White 1.e4 and 1.d4, and a Black Sicilian (1.e4 c5).
const realPicks: Pick[] = [
  { id: 1, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] },
  { id: 1, side: 'white', eco: 'A40', name: "Queen's Pawn Game", sans: ['d4'] },
  { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
];

let data: OpeningData;
let eco: EcoGraph;
let ecoName: (k: PositionKey) => string | undefined;
beforeAll(() => {
  data = loadBundleData();
  eco = graph(loadVendoredEco());
  ecoName = (k) => eco.nodes.get(k)?.opening?.name;
});

/** `b` follows `a` on a line: b's path is a's path, a's move, then one reply. */
function follows(a: Card, b: Card): boolean {
  return (
    b.ply === a.ply + 2 &&
    b.path[a.ply]!.uci === a.accepted[0] &&
    a.path.every((m, i) => b.path[i]!.uci === m.uci)
  );
}

function checkLessons(rep: Repertoire, lessons: Lesson[]): void {
  // Every card is in exactly one lesson.
  const seen = lessons.flatMap((l) => l.cards);
  expect(new Set(seen).size).toBe(seen.length);
  expect(new Set(seen)).toEqual(new Set(rep.cards.keys()));
  lessons.forEach((lesson, i) => {
    const cards = lesson.cards.map((c) => rep.cards.get(c)!);
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards.length).toBeLessThanOrEqual(6);
    expect(lesson.id).toBe(`${lesson.side}:${lesson.cards[0]}`);
    expect(lesson.reach).toBe(cards[0]!.reach);
    for (const card of cards) expect(card.side).toBe(lesson.side);
    // Each next card follows the previous one and is its most reached follower; neither the
    // position after the previous card's move nor the next card has a name.
    const followers = (a: Card) => [...rep.cards.values()].filter((c) => follows(a, c));
    for (let j = 1; j < cards.length; j++) {
      const [a, b] = [cards[j - 1]!, cards[j]!];
      expect(follows(a, b)).toBe(true);
      expect(Math.max(...followers(a).map((c) => c.reach))).toBe(b.reach);
      expect(ecoName(key(b.path.slice(0, a.ply + 1).map((m) => m.san)))).toBeUndefined();
      expect(ecoName(b.key)).toBeUndefined();
    }
    // A lesson ends at six cards, at a name, or where the last card has no follower.
    const last = cards.at(-1)!;
    if (cards.length < 6) {
      const after = key([...last.path, { san: last.reason.san }].map((m) => m.san));
      const next = followers(last).sort((x, y) => y.reach - x.reach)[0];
      expect(ecoName(after) !== undefined || next === undefined || ecoName(next.key) !== undefined).toBe(true);
    }
    // Reach descending, then id.
    const next = lessons[i + 1];
    if (next) expect(lesson.reach > next.reach || (lesson.reach === next.reach && lesson.id < next.id)).toBe(true);
  });
}

describe('splitLessons on the committed bundle', () => {
  it('puts every card in one lesson of at most six cards along a line', () => {
    fc.assert(
      fc.property(fc.constantFrom(...realPicks), fc.integer({ min: 20, max: 500 }), (p, coverage) => {
        const rep = buildRepertoire(data, eco, [p], none, { coverage, ...noStops });
        checkLessons(rep, splitLessons(rep, ecoName));
      }),
      { numRuns: 20 },
    );
  });

  it('records lesson counts and sizes', () => {
    const rows: string[] = [];
    for (const p of realPicks) {
      for (const coverage of [20, 100, 500]) {
        const rep = buildRepertoire(data, eco, [p], none, { coverage, ...noStops });
        const lessons = splitLessons(rep, ecoName);
        const sizes = new Map<number, number>();
        for (const l of lessons) sizes.set(l.cards.length, (sizes.get(l.cards.length) ?? 0) + 1);
        const histogram = [...sizes].sort(([a], [b]) => a - b).map(([s, n]) => `${s}:${n}`).join(' ');
        rows.push(`${p.side} ${p.sans.join(' ')} @1/${coverage}: ${rep.cards.size} cards, ${lessons.length} lessons (size:count ${histogram})`);
      }
    }
    console.info(rows.join('\n'));
    const at100 = (p: Pick) => {
      const rep = buildRepertoire(data, eco, [p], none, { coverage: 100, ...noStops });
      return { cards: rep.cards.size, lessons: splitLessons(rep, ecoName).length };
    };
    // Measured when the end rule was built (2026-12-05).
    expect(at100(realPicks[0]!)).toEqual({ cards: 64, lessons: 43 });
    expect(at100(realPicks[2]!)).toEqual({ cards: 48, lessons: 29 });
  });
});
