import { describe, expect, test } from 'vitest';
import {
  buildRepertoire,
  buildSession,
  compareCards,
  isDue,
  learningItems,
  newCardsLeft,
  keyAfterMoves,
  replay,
  retryItem,
  splitLessons,
  type AcceptedEntry,
  type Card,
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
const elsewhere = ['Nf3', 'Nf6', 'g3', 'g6', 'Bg2', 'Bg7', 'O-O', 'O-O'].map((_, i, all) => key(all.slice(0, i + 1)));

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

  test('new cards left today count each card introduced in the local day once', () => {
    const s = settings({ newPerDay: 10 });
    const log = [
      // Three cards today, one of them twice.
      ...elsewhere.slice(0, 3).flatMap((c) => introducedOnly(c, dayStart + HOUR)),
      ...introducedOnly(elsewhere[0]!, dayStart + 2 * HOUR),
      // Yesterday, and tomorrow (a clock set back): not today.
      ...introducedOnly(elsewhere[3]!, dayStart - 1),
      ...introducedOnly(elsewhere[4]!, dayStart + DAY),
      // No grade and no introduced flag: not an introduction.
      { ...entry(dayStart + HOUR, elsewhere[5]!, null), flags: [] },
      // Graded today: a review, not an introduction.
      entry(dayStart + HOUR, elsewhere[6]!, 'good'),
    ];
    expect(newCardsLeft(log, s, now)).toBe(7);
    expect(newCardsLeft(log, s, dayStart + DAY - 1)).toBe(7);
    // Next local day: only the entry dated then counts.
    expect(newCardsLeft(log, s, dayStart + DAY)).toBe(9);
    expect(newCardsLeft(log, settings({ newPerDay: 2 }), now)).toBe(0);
    expect(newCardsLeft([], settings({ newPerDay: 0 }), now)).toBe(0);

    // The session uses the same count: with four more introduced today, three of six one-card lessons.
    const rep = repertoire(singleLine(long));
    const ones = [0, 2, 4, 6, 8, 10].map((n) => lesson([l(n)]));
    const busier = [...log, ...elsewhere.slice(3, 7).flatMap((c) => introducedOnly(c, dayStart + 3 * HOUR))];
    expect(newCardsLeft(busier, s, now)).toBe(3);
    const items = buildSession(rep, ones, replay(busier, s), busier, s, now, dayStart);
    expect(items.filter((i) => i.kind === 'lesson-intro').map((i) => i.lessonId)).toEqual(ones.slice(0, 3).map((x) => x.id));
  });

  test('newPerDay must be a whole number from 0, and sessionSize a whole number from 1', () => {
    const rep = repertoire(singleLine(long));
    const calls = (s: SessionSettings) => [
      () => buildSession(rep, [], new Map(), [], s, now, dayStart),
      () => learningItems(rep, new Map(), s, now, new Set()),
      () => newCardsLeft([], s, now),
    ];
    const bad = [Number.NaN, Number.POSITIVE_INFINITY, 2.5, -1];
    for (const newPerDay of bad) for (const call of calls(settings({ newPerDay }))) expect(call).toThrow(RangeError);
    for (const sessionSize of [...bad, 0]) for (const call of calls(settings({ sessionSize }))) expect(call).toThrow(RangeError);
    for (const call of calls(settings({ newPerDay: 0, sessionSize: 1 }))) expect(call).not.toThrow();
  });

  test('when more cards are due than the session size, the most reached are taken, then shown in repertoire order', () => {
    // 1.e4 in 1,000 games and 1.d4 in 3,000: White plays 1.e4 (reach 1), then meets 1…c5 in 40%
    // of games; Black meets 1.d4 in 75%.
    const rep = repertoire(
      [
        { line: [], san: 'e4', games: 1000 },
        { line: [], san: 'd4', games: 3000 },
        { line: ['e4'], san: 'e5', games: 600 },
        { line: ['e4'], san: 'c5', games: 400 },
        { line: ['e4', 'e5'], san: 'Nf3', games: 600 },
        { line: ['e4', 'c5'], san: 'Nf3', games: 400 },
        { line: ['d4'], san: 'd5', games: 3000 },
      ],
      [kingsPawn, { id: 2, side: 'black', eco: 'X00', name: 'Line 2', sans: ['d4', 'd5'] }],
    );
    const sicilian = key(['e4', 'c5']);
    const d4 = key(['d4']);
    const openSicilian = key(['e4', 'e5']);
    expect([sicilian, d4, openSicilian].map((c) => rep.cards.get(c)?.reach)).toEqual([0.4, 0.75, 0.6]);
    const log = [sicilian, d4, openSicilian].flatMap((c) => introducedOnly(c));
    const dueSteps = (sessionSize: number) =>
      session(rep, log, settings({ newPerDay: 0, sessionSize })).map((i) => [i.side, modes(i).filter(([, m]) => m === 'due')]);
    // In repertoire order the White card after 1…c5 comes first; by reach the Black card does.
    expect(dueSteps(1)).toEqual([['black', [[d4, 'due']]]]);
    expect(dueSteps(2)).toEqual([
      ['white', [[openSicilian, 'due']]],
      ['black', [[d4, 'due']]],
    ]);
    expect(dueSteps(3)).toEqual([
      ['white', [[sicilian, 'due']]],
      ['white', [[openSicilian, 'due']]],
      ['black', [[d4, 'due']]],
    ]);
  });

  test('on equal reach the due card earlier in repertoire order is taken', () => {
    const rep = repertoire(singleLine(long));
    const log = [l(2), l(4)].flatMap((c) => introducedOnly(c));
    expect(session(rep, log, settings({ newPerDay: 0, sessionSize: 1 })).map(modes)).toEqual([
      [[l(0), 'auto'], [l(2), 'due']],
    ]);
  });

  test('stops at the first lesson that does not fit, even when a smaller one further down would', () => {
    // A White lesson of four cards and an unrelated Black lesson of two.
    const rep = repertoire([...singleLine(long), ...singleLine(['d4', 'd5', 'c4', 'e6'])], [
      kingsPawn,
      { id: 2, side: 'black', eco: 'X00', name: 'Line 2', sans: ['d4', 'd5'] },
    ]);
    const four = lesson([l(0), l(2), l(4), l(6)]);
    const black = [key(['d4']), key(['d4', 'd5', 'c4'])];
    expect(black.every((c) => rep.cards.get(c)?.side === 'black')).toBe(true);
    const two: Lesson = { id: `black:${black[0]}`, side: 'black', name: '', cards: black, reach: 1 };
    // Seven introduced today: three left.
    const s = settings({ newPerDay: 10 });
    const log = elsewhere.slice(0, 7).flatMap((c) => introducedOnly(c, dayStart + HOUR));
    const intros = (lessons: Lesson[]) =>
      buildSession(rep, lessons, replay(log, s), log, s, now, dayStart)
        .filter((i) => i.kind === 'lesson-intro')
        .map((i) => i.lessonId);
    // The four-card lesson does not fit: the two-card lesson after it waits for another day.
    expect(intros([four, two])).toEqual([]);
    expect(intros([two, four])).toEqual([two.id]);
  });
});

describe('show items: a learned card whose move was edited is shown once (DIRECTIVES 1.16 §4.2)', () => {
  /** An entry showing a card's edited move: assisted, no grade, flag `shown`. */
  const shown = (ts: number, cardKey: PositionKey): LogEntry => ({ ...entry(ts, cardKey, null), flags: ['shown'] });
  const edited = (entries: [PositionKey, number][]) => new Map(entries);
  const showSession = (rep: Repertoire, log: LogEntry[], edits: ReadonlyMap<PositionKey, number>, s = settings()) =>
    buildSession(rep, splitLessons(rep, () => undefined, 6), replay(log, s), log, s, now, dayStart, edits);
  /** `learned`, introduced with `move`: the move the card was learned with. */
  const learnedAs = (cardKey: PositionKey, move: string, at = now - HOUR): LogEntry[] =>
    learned(cardKey, at).map((e) => (e.grade === null ? { ...e, move } : e));
  /** The repertoire of `long` with your accepted moves at the card after 1.e4 e5 (2.Nf3 on the line). */
  const withAccepted = (moves: string[]) =>
    buildRepertoire(fixtureData(singleLine(long)), noNames, [kingsPawn], new Map([[l(2), { key: l(2), moves, source: 'edited' }]]), repSettings);
  const kinds = (items: Item[]) => items.map((i) => i.kind);

  test('new cards left today do not count a shown entry', () => {
    const log = [shown(dayStart + HOUR, elsewhere[0]!), ...introducedOnly(elsewhere[1]!, dayStart + HOUR)];
    expect(newCardsLeft(log, settings({ newPerDay: 10 }), now)).toBe(9);
  });

  test('an edit after the card\'s last log entry gives a show item before the reviews', () => {
    const rep = repertoire(singleLine(long));
    // Learned: l(0) and l(2), not due; l(4) introduced only, so due; l(2) learned with 2.Bc4 and
    // changed to 2.Nf3 after its last review.
    const log = [...learned(l(0)), ...learnedAs(l(2), 'f1c4'), ...introducedOnly(l(4))];
    const items = showSession(rep, log, edited([[l(2), now - 5 * MIN]]), settings({ newPerDay: 0 }));
    expect(items.map((i) => i.kind)).toEqual(['show', 'review']);
    const [show] = items;
    expect(show!.side).toBe('white');
    // The line plays itself to the card, which shows its (new) first accepted move.
    expect(show!.steps.map((st) => st.key)).toEqual([0, 1, 2].map(l));
    expect(modes(show!)).toEqual([
      [l(0), 'auto'],
      [l(2), 'new'],
    ]);
    expect(show!.steps.at(-1)).toMatchObject({ uci: rep.cards.get(l(2))!.accepted[0], accepted: rep.cards.get(l(2))!.accepted });
  });

  test('a card shown in a session is not asked as a review in it, and is auto on other lines (DIRECTIVES 1.17)', () => {
    const rep = repertoire(singleLine(long));
    // l(0), l(2) and l(4) introduced only, so all due; l(2) introduced with 2.Bc4, now 2.Nf3.
    const intro = (c: PositionKey, move: string) => ({ ...entry(now - 3 * DAY, c, null), move });
    const log = [intro(l(0), 'e2e4'), intro(l(2), 'f1c4'), intro(l(4), 'f1c4')];
    const s = settings({ newPerDay: 0 });
    const items = showSession(rep, log, edited([[l(2), now - 5 * MIN]]), s);
    expect(kinds(items)).toEqual(['show', 'review']);
    expect(items[0]!.steps.at(-1)!.key).toBe(l(2));
    // The review asks l(0) and l(4); l(2) on its line plays itself (not due, not check).
    expect(modes(items[1]!)).toEqual([
      [l(0), 'due'],
      [l(2), 'auto'],
      [l(4), 'due'],
    ]);
    expect(items.some((i) => i.kind !== 'show' && modes(i).some(([k, m]) => k === l(2) && m !== 'auto'))).toBe(false);
    // It stays due: once the show is logged, the next session asks it.
    const later = now + 2 * MIN;
    const shownLog = [...log, { ...shown(now + MIN, l(2)), move: 'g1f3' }];
    const next = buildSession(rep, [], replay(shownLog, s), shownLog, s, later, dayStart, edited([[l(2), now - 5 * MIN]]));
    expect(kinds(next)).toEqual(['review']);
    expect(modes(next[0]!)).toEqual([
      [l(0), 'due'],
      [l(2), 'due'],
      [l(4), 'due'],
    ]);
  });

  test('a shown card is not shown again: its last log entry is after the edit', () => {
    const rep = repertoire(singleLine(long));
    const edit = now - 5 * MIN;
    const log = [...learnedAs(l(2), 'f1c4'), { ...shown(now - MIN, l(2)), move: 'g1f3' }];
    expect(showSession(rep, log, edited([[l(2), edit]]), settings({ newPerDay: 0 }))).toEqual([]);
    // A review after the edit counts too; an edit at the same moment as the last entry is not after it.
    const reviewed = [...learnedAs(l(2), 'f1c4'), entry(now - MIN, l(2), 'good')];
    expect(showSession(rep, reviewed, edited([[l(2), edit]]), settings({ newPerDay: 0 }))).toEqual([]);
    expect(showSession(rep, learnedAs(l(2), 'f1c4'), edited([[l(2), now - 10 * MIN]]), settings({ newPerDay: 0 }))).toEqual([]);
  });

  test('a card with no state, or not in the repertoire, is not shown', () => {
    const rep = repertoire(singleLine(long));
    const log = learned(elsewhere[0]!);
    const items = showSession(rep, log, edited([[l(2), now - 5 * MIN], [elsewhere[0]!, now - 5 * MIN]]), settings({ newPerDay: 0 }));
    expect(items).toEqual([]);
  });

  test('show items do not count toward the session size; at most the session size of them, the most reached first, in repertoire order', () => {
    const rep = repertoire(singleLine(long));
    const cards = [0, 2, 4, 6].map(l);
    // All four learned and edited; l(8) and l(10) introduced only, so due.
    const log = [...cards.flatMap((c) => learnedAs(c, 'a2a3')), ...introducedOnly(l(8)), ...introducedOnly(l(10))];
    const edits = edited(cards.map((c) => [c, now - 5 * MIN]));
    const items = showSession(rep, log, edits, settings({ newPerDay: 0, sessionSize: 2 }));
    expect(items.map((i) => i.kind)).toEqual(['show', 'show', 'review']);
    // Equal reach: repertoire order decides which two.
    expect(items.slice(0, 2).map((i) => i.steps.at(-1)!.key)).toEqual([l(0), l(2)]);
    // The review still asks both due cards.
    expect(modes(items[2]!).filter(([, m]) => m === 'due')).toEqual([
      [l(8), 'due'],
      [l(10), 'due'],
    ]);
  });

  test('"Also accept": the first accepted move is the one learned, so no show (DIRECTIVES 1.16)', () => {
    const rep = withAccepted(['g1f3', 'b1c3']);
    const log = learnedAs(l(2), 'g1f3');
    expect(kinds(showSession(rep, log, edited([[l(2), now - 5 * MIN]]), settings({ newPerDay: 0 })))).toEqual([]);
  });

  test('removing a second accepted move leaves the first, the one learned: no show', () => {
    // Learned with 2.Nf3 while 2.Nf3 and 2.Nc3 were accepted; 2.Nc3 removed after the last review.
    const rep = withAccepted(['g1f3']);
    const log = learnedAs(l(2), 'g1f3');
    expect(kinds(showSession(rep, log, edited([[l(2), now - 5 * MIN]]), settings({ newPerDay: 0 })))).toEqual([]);
  });

  test('a change that is undone (2.Bc4, then back to 2.Nf3) leaves the move learned: no show', () => {
    const rep = withAccepted(['g1f3']);
    const log = learnedAs(l(2), 'g1f3');
    // The last edit (back to 2.Nf3) is after the last review; the one before it does not matter.
    expect(kinds(showSession(rep, log, edited([[l(2), now - 4 * MIN]]), settings({ newPerDay: 0 })))).toEqual([]);
    // Kept at 2.Bc4, it is shown.
    const changed = buildRepertoire(fixtureData(singleLine(long)), noNames, [kingsPawn], new Map([[l(2), { key: l(2), moves: ['f1c4'], source: 'edited' as const }]]), repSettings);
    expect(kinds(showSession(changed, log, edited([[l(2), now - 4 * MIN]]), settings({ newPerDay: 0 })))).toEqual(['show']);
  });

  test('the move compared is the one last introduced or shown', () => {
    // Learned with 2.Bc4, changed to 2.Nf3 and shown with it; then changed back to 2.Bc4: shown again.
    const log = [...learnedAs(l(2), 'f1c4', now - 3 * HOUR), { ...shown(now - 2 * HOUR, l(2)), move: 'g1f3' }];
    const back = withAccepted(['f1c4']);
    expect(kinds(showSession(back, log, edited([[l(2), now - 5 * MIN]]), settings({ newPerDay: 0 })))).toEqual(['show']);
    // Changed back to 2.Nf3 instead, the move last shown: no show.
    const same = withAccepted(['g1f3']);
    expect(kinds(showSession(same, log, edited([[l(2), now - 5 * MIN]]), settings({ newPerDay: 0 })))).toEqual([]);
  });

  test('without edits there are no show items', () => {
    const rep = repertoire(singleLine(long));
    const log = learned(l(2));
    const s = settings({ newPerDay: 0 });
    expect(buildSession(rep, [], replay(log, s), log, s, now, dayStart)).toEqual([]);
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

describe('retryItem', () => {
  test('a failed card comes back as a one-card retry item', () => {
    const rep = repertoire(singleLine(long));
    const item = retryItem(rep, l(4));
    expect(item && [item.kind, item.side, item.lessonId]).toEqual(['retry', 'white', undefined]);
    expect(item && modes(item)).toEqual([[l(0), 'auto'], [l(2), 'auto'], [l(4), 'due']]);
    expect(item?.steps.map((st) => st.uci)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4']);
  });

  test('a key that is not a card gives no item', () => {
    expect(retryItem(repertoire(singleLine(long)), l(1))).toBeUndefined();
  });
});

describe('compareCards', () => {
  const card = (side: Card['side'], path: string[], uci: string): Card => ({
    key: `${side}:${[...path, uci].join(' ')}` as PositionKey,
    side,
    accepted: [uci],
    reason: { uci, san: uci, games: 0, share: 0, rule: 'practical' },
    reach: 1,
    ply: path.length,
    path: path.map((u) => ({ uci: u, san: u })),
    name: '',
    pickId: 1,
  });

  test('puts White first, then orders by the line, a line before the lines it leads to', () => {
    const cards = [
      card('black', ['e2e4'], 'c7c5'),
      card('white', ['e2e4', 'c7c5'], 'g1f3'),
      card('black', ['d2d4'], 'g8f6'),
      card('white', [], 'e2e4'),
      card('black', ['e2e4', 'c7c5', 'g1f3'], 'd7d6'),
    ];
    expect([...cards].sort(compareCards).map((c) => c.key)).toEqual([
      'white:e2e4',
      'white:e2e4 c7c5 g1f3',
      'black:d2d4 g8f6',
      'black:e2e4 c7c5',
      'black:e2e4 c7c5 g1f3 d7d6',
    ]);
  });

  test('orders by the first accepted move after the path', () => {
    const a = card('white', [], 'd2d4');
    const b = card('white', [], 'e2e4');
    expect(compareCards(a, b)).toBeLessThan(0);
    expect(compareCards(b, a)).toBeGreaterThan(0);
    expect(compareCards(a, a)).toBe(0);
  });
});
