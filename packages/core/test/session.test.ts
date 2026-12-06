import { describe, expect, test } from 'vitest';
import {
  buildRepertoire,
  buildSession,
  isDue,
  learningItems,
  keyAfterMoves,
  replay,
  splitLessons,
  type AcceptedEntry,
  type EcoGraph,
  type Item,
  type Lesson,
  type LogEntry,
  type Pick,
  type PositionKey,
  type Repertoire,
  type SessionSettings,
  type StepMode,
} from '../src/index';
import { buildEcoGraph } from '../src/index';
import { fixtureData, type FixtureEntry } from './opening-fixture';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Local days start at 07:00 UTC (04:00 at UTC−3). */
const OFFSET = 7 * HOUR;
const dayStart = Date.UTC(2026, 11, 6, 7, 0, 0);
const now = dayStart + 5 * HOUR;

const settings = (s: Partial<SessionSettings> = {}): SessionSettings => ({
  newPerDay: 10,
  sessionSize: 10,
  retention: 0.9,
  dayStartOffset: OFFSET,
  ...s,
});

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const noNames: EcoGraph = (() => {
  const built = buildEcoGraph([]);
  if (!built.ok) throw new Error('empty ECO graph');
  return built.value;
})();
const none = new Map<PositionKey, AcceptedEntry>();
const kingsPawn: Pick = { id: 1, side: 'white', eco: 'X00', name: 'Line 1', sans: ['e4'] };
const repSettings = { coverage: 100, minGames: 50, depth: 15, advantageStop: 101 };

/** Each move of `sans` played in 1,000 games, so every position on the line has reach 1. */
function singleLine(sans: string[]): FixtureEntry[] {
  return sans.map((san, i) => ({ line: sans.slice(0, i), san, games: 1000 }));
}

function repertoire(entries: FixtureEntry[], picks: Pick[] = [kingsPawn]): Repertoire {
  return buildRepertoire(fixtureData(entries), noNames, picks, none, repSettings);
}

// White cards at plies 0, 2, 4, … of one line.
const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3'];
const k = (n: number) => key(line.slice(0, n));

// Six White cards on one line, at plies 0, 2, …, 10.
const long = [...line, 'd6', 'O-O'];
const l = (n: number) => key(long.slice(0, n));
const lesson = (cards: PositionKey[], reach = 1): Lesson => ({ id: `white:${cards[0]}`, side: 'white', name: '', cards, reach });
/** Positions outside the repertoire, introduced today on another line. */
const elsewhere = ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7'].map((_, i, all) => key(all.slice(0, i + 1)));

function entry(ts: number, cardKey: PositionKey, grade: LogEntry['grade']): LogEntry {
  return grade === null
    ? { v: 1, ts, cardKey, move: 'e2e4', grade, assisted: true, flags: ['introduced'], source: 'drill' }
    : { v: 1, ts, cardKey, move: 'e2e4', grade, assisted: false, flags: [], source: 'drill' };
}

/** Introduced at `at` and never graded: due at once. */
const introducedOnly = (cardKey: PositionKey, at = now - 3 * DAY): LogEntry[] => [entry(at, cardKey, null)];
/** Introduced at `at`, learned, and last reviewed ten minutes ago (in review, not due today). */
const learned = (cardKey: PositionKey, at = now - HOUR): LogEntry[] => [
  entry(at, cardKey, null),
  entry(at, cardKey, 'good'),
  entry(at + 10 * MIN, cardKey, 'good'),
  entry(now - 10 * MIN, cardKey, 'good'),
];

function session(rep: Repertoire, log: LogEntry[], s: SessionSettings = settings(), lessonLength = 6): Item[] {
  const lessons = splitLessons(rep, () => undefined, lessonLength);
  return buildSession(rep, lessons, replay(log, s), log, s, now, dayStart);
}

/** The mode of each step of yours, by key. */
function modes(item: Item): [PositionKey, StepMode][] {
  return item.steps.filter((st) => st.mine).map((st) => [st.key, st.mode]);
}

describe('buildSession', () => {
  test('due cards on one line make one item', () => {
    const rep = repertoire(singleLine(line));
    const log = [...introducedOnly(k(0)), ...learned(k(2)), ...introducedOnly(k(4)), ...learned(k(6)), ...learned(k(8))];
    const s = settings({ newPerDay: 0 });
    expect(isDue(replay(log, s).get(k(2))!, now, s)).toBe(false);
    const items = session(rep, log, s);
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item!.kind).toBe('review');
    expect(item!.side).toBe('white');
    // The item ends at C (ply 4): A due, B check, C due.
    expect(item!.steps.map((st) => st.key)).toEqual([0, 1, 2, 3, 4].map(k));
    expect(modes(item!)).toEqual([
      [k(0), 'due'],
      [k(2), 'check'],
      [k(4), 'due'],
    ]);
    expect(item!.steps[4]).toMatchObject({ uci: 'f1c4', san: 'Bc4', mine: true, accepted: ['f1c4'] });
    expect(item!.steps[1]).toMatchObject({ uci: 'e7e5', san: 'e5', mine: false, mode: 'auto', accepted: [] });
  });

  // Two lines through A (start): 1.e4 e5 (0.6) and 1.e4 c5 (0.4), one more card of yours on each.
  const branches: FixtureEntry[] = [
    { line: [], san: 'e4', games: 1000 },
    { line: ['e4'], san: 'e5', games: 600 },
    { line: ['e4'], san: 'c5', games: 400 },
    { line: ['e4', 'e5'], san: 'Nf3', games: 600 },
    { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
    { line: ['e4', 'e5', 'Nf3'], san: 'Nc6', games: 600 },
    { line: ['e4', 'c5', 'Nf3'], san: 'd6', games: 400 },
    { line: ['e4', 'e5', 'Nf3', 'Nc6'], san: 'Bc4', games: 600 },
    { line: ['e4', 'c5', 'Nf3', 'd6'], san: 'd4', games: 400 },
  ];
  const [a, e5, c5, e5Nc6, c5d6] = [[], ['e4', 'e5'], ['e4', 'c5'], ['e4', 'e5', 'Nf3', 'Nc6'], ['e4', 'c5', 'Nf3', 'd6']].map(key);

  test('a card is asked once per session', () => {
    const rep = repertoire(branches);
    const log = [a!, e5!, c5!, e5Nc6!, c5d6!].flatMap((c) => introducedOnly(c));
    const items = session(rep, log, settings({ newPerDay: 0 }));
    // Repertoire order: c7c5 before e7e5. Both lines are as deep; the first in order asks A.
    expect(items.map(modes)).toEqual([
      [[a, 'due'], [c5, 'due'], [c5d6, 'due']],
      [[a, 'auto'], [e5, 'due'], [e5Nc6, 'due']],
    ]);
  });

  test('session size caps due positions', () => {
    const rep = repertoire(singleLine(line));
    const log = [k(0), k(2), k(4)].flatMap((c) => introducedOnly(c));
    const items = session(rep, log, settings({ newPerDay: 0, sessionSize: 2 }));
    // The first two in repertoire order; the third waits for another session.
    expect(items.map(modes)).toEqual([[[k(0), 'due'], [k(2), 'due']]]);
  });

  test("the daily new limit counts today's introductions", () => {
    const rep = repertoire(singleLine(long));
    const log = elsewhere.slice(0, 7).flatMap((c) => introducedOnly(c, dayStart + HOUR));
    // An introduction yesterday does not count.
    log.push(...introducedOnly(elsewhere[7]!, dayStart - HOUR));
    const two = lesson([l(0), l(2)]);
    const four = lesson([l(4), l(6), l(8), l(10)]);
    const s = settings();
    const items = buildSession(rep, [two, four], new Map(), log, s, now, dayStart);
    expect(items.map((i) => [i.kind, i.lessonId])).toEqual([
      ['lesson-intro', two.id],
      ['lesson-quiz', two.id],
    ]);
    expect(modes(items[0]!)).toEqual([[l(0), 'new'], [l(2), 'new']]);
    expect(modes(items[1]!)).toEqual([[l(0), 'due'], [l(2), 'due']]);
    expect(items[1]!.steps).toEqual(items[0]!.steps.map((st) => (st.mine ? { ...st, mode: 'due' } : st)));
  });

  test('a lesson waits for the cards on its line', () => {
    const rep = repertoire(singleLine(long));
    const first = lesson([l(0), l(2)]);
    const next = lesson([l(4), l(6)]);
    const intros = (lessons: Lesson[], log: LogEntry[] = []) =>
      buildSession(rep, lessons, replay(log, settings()), log, settings(), now, dayStart)
        .filter((i) => i.kind === 'lesson-intro')
        .map((i) => i.lessonId);
    // Listed first, the deeper lesson waits: its line holds cards not yet introduced.
    expect(intros([next, first])).toEqual([first.id]);
    // A lesson chosen earlier in the session counts as introduced: the line's lessons follow each other.
    expect(intros([first, next])).toEqual([first.id, next.id]);
    // One card of yours on its line still new: it waits.
    expect(intros([next], learned(l(0), now - 3 * DAY))).toEqual([]);
    expect(intros([next], [...learned(l(0), now - 3 * DAY), ...learned(l(2), now - 3 * DAY)])).toEqual([next.id]);
  });

  test('a partly introduced lesson introduces only its new cards, and only they count', () => {
    const rep = repertoire(singleLine(long));
    const four = lesson([l(0), l(2), l(4), l(6)]);
    // Two of its cards learned on an earlier day (lessons are rebuilt when settings change), and
    // eight cards introduced today elsewhere: two left today, as many as the lesson's new cards.
    const log = [
      ...learned(l(0), now - 3 * DAY),
      ...learned(l(2), now - 3 * DAY),
      ...elsewhere.flatMap((c) => introducedOnly(c, dayStart + HOUR)),
    ];
    const items = buildSession(rep, [four], replay(log, settings()), log, settings(), now, dayStart);
    expect(items.map((i) => i.kind)).toEqual(['lesson-intro', 'lesson-quiz']);
    expect(modes(items[0]!)).toEqual([[l(0), 'auto'], [l(2), 'auto'], [l(4), 'new'], [l(6), 'new']]);
    expect(modes(items[1]!)).toEqual([[l(0), 'auto'], [l(2), 'auto'], [l(4), 'due'], [l(6), 'due']]);
  });

  test('a lesson larger than the daily limit is cut to its first cards on a day with no introductions', () => {
    const rep = repertoire(singleLine(long));
    const six = lesson([0, 2, 4, 6, 8, 10].map(l));
    const s = settings({ newPerDay: 4 });
    const run = (lessons: Lesson[], log: LogEntry[] = []) => buildSession(rep, lessons, replay(log, s), log, s, now, dayStart);

    const items = run([six]);
    expect(items.map((i) => [i.kind, i.lessonId])).toEqual([['lesson-intro', six.id], ['lesson-quiz', six.id]]);
    // The item ends at the last card introduced.
    expect(modes(items[0]!)).toEqual([[l(0), 'new'], [l(2), 'new'], [l(4), 'new'], [l(6), 'new']]);
    expect(items[0]!.steps).toHaveLength(7);

    // Not after an introduction today.
    expect(run([six], introducedOnly(elsewhere[0]!, dayStart + HOUR))).toEqual([]);
    // Nor after a lesson chosen earlier in this session.
    const one = lesson([key(['d4'])]);
    const withBlack = repertoire([...singleLine(long), ...singleLine(['d4', 'd5'])], [
      kingsPawn,
      { id: 2, side: 'black', eco: 'X00', name: 'Line 2', sans: ['d4', 'd5'] },
    ]);
    const blackOne: Lesson = { ...one, id: `black:${key(['d4'])}`, side: 'black' };
    expect(
      buildSession(withBlack, [blackOne, six], new Map(), [], s, now, dayStart).map((i) => [i.kind, i.lessonId]),
    ).toEqual([['lesson-intro', blackOne.id], ['lesson-quiz', blackOne.id]]);
  });

  test('order: reviews, intros, quizzes', () => {
    const rep = repertoire([...singleLine(long), ...singleLine(['d4', 'd5'])], [
      kingsPawn,
      { id: 2, side: 'black', eco: 'X00', name: 'Line 2', sans: ['d4', 'd5'] },
    ]);
    const d4 = key(['d4']);
    // Due: a Black card and a White card. New: two White lessons on one line.
    const log = [...introducedOnly(d4), ...introducedOnly(l(0))];
    const first = lesson([l(2), l(4)]);
    const next = lesson([l(6), l(8)]);
    const items = buildSession(rep, [first, next], replay(log, settings()), log, settings(), now, dayStart);
    expect(items.map((i) => [i.kind, i.side, i.lessonId])).toEqual([
      ['review', 'white', undefined],
      ['review', 'black', undefined],
      ['lesson-intro', 'white', first.id],
      ['lesson-intro', 'white', next.id],
      ['lesson-quiz', 'white', first.id],
      ['lesson-quiz', 'white', next.id],
    ]);
    expect(modes(items[1]!)).toEqual([[d4, 'due']]);
  });

  test('dayStart must be the start of the local day holding now', () => {
    const rep = repertoire(singleLine(long));
    const run = (start: number, at = now) => () => buildSession(rep, [], new Map(), [], settings(), at, start);
    expect(run(dayStart)).not.toThrow();
    // Just before 07:00 UTC the local day is still the day before.
    expect(run(dayStart - DAY, dayStart - 1)).not.toThrow();
    expect(run(dayStart, dayStart - 1)).toThrow(RangeError);
    // UTC midnight, or a day early: not the local day.
    expect(run(dayStart - OFFSET)).toThrow(RangeError);
    expect(run(dayStart - DAY)).toThrow(RangeError);
    // An offset outside one day, even with nothing to review.
    const bad = settings({ dayStartOffset: OFFSET + DAY });
    expect(() => buildSession(rep, [], new Map(), [], bad, now, dayStart)).toThrow(RangeError);
    expect(() => learningItems(rep, new Map(), bad, now, new Set())).toThrow(RangeError);
  });
});

describe('learningItems', () => {
  test('learning cards that fall due come back as one-card items', () => {
    const rep = repertoire(singleLine(long));
    const log = [
      // Never graded: the lesson quiz asks it, not a learning item.
      ...introducedOnly(l(0)),
      // In learning, its 10-minute step over.
      entry(now - 15 * MIN, l(2), null),
      entry(now - 15 * MIN, l(2), 'good'),
      // In learning, its step not over yet.
      entry(now - MIN, l(4), null),
      entry(now - MIN, l(4), 'good'),
      // In review, not due.
      ...learned(l(6)),
      // In relearning after a miss, its step over (twice: one is excluded below).
      ...learned(l(8), now - 3 * DAY).map((e) => ({ ...e, ts: Math.min(e.ts, now - 20 * MIN) })),
      entry(now - 15 * MIN, l(8), 'again'),
      ...learned(l(10), now - 3 * DAY).map((e) => ({ ...e, ts: Math.min(e.ts, now - 20 * MIN) })),
      entry(now - 15 * MIN, l(10), 'again'),
    ];
    const s = settings();
    const items = learningItems(rep, replay(log, s), s, now, new Set([l(10)]));
    expect(items.map((i) => [i.kind, i.side, i.lessonId])).toEqual([
      ['learning', 'white', undefined],
      ['learning', 'white', undefined],
    ]);
    expect(items.map(modes)).toEqual([
      [[l(0), 'auto'], [l(2), 'due']],
      [[l(0), 'auto'], [l(2), 'auto'], [l(4), 'auto'], [l(6), 'auto'], [l(8), 'due']],
    ]);
  });
});
