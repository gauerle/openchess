import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { State } from 'ts-fsrs';
import { Chess } from 'chessops/chess';
import {
  buildEcoGraph,
  buildRepertoire,
  buildSession,
  ecoNameAt,
  isDue,
  learningItems,
  positionKey,
  replay,
  sideToMove,
  splitLessons,
  type AcceptedEntry,
  type CardState,
  type Grade,
  type Item,
  type Lesson,
  type LogEntry,
  type Pick,
  type PositionKey,
  type Repertoire,
  type SessionSettings,
} from '../src/index';
import { playFromKey } from '../src/repertoire';
import { loadBundleData } from './bundle-data';
import { loadVendoredEco } from './eco-data';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const t0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const START = positionKey(Chess.default());

// Real bundle (§14): White 1.e4, and a Black Sicilian (1.e4 c5), in one repertoire.
const picks: Pick[] = [
  { id: 1, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] },
  { id: 2, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
];

let reps: Repertoire[];
let nameAt: (k: PositionKey) => string | undefined;
beforeAll(() => {
  const data = loadBundleData();
  const built = buildEcoGraph(loadVendoredEco());
  if (!built.ok) throw new Error('vendored ECO data does not build');
  nameAt = ecoNameAt(built.value);
  const none = new Map<PositionKey, AcceptedEntry>();
  reps = [
    buildRepertoire(data, built.value, picks, none, { coverage: 100, minGames: 50, depth: 12, advantageStop: 60 }),
    buildRepertoire(data, built.value, picks, none, { coverage: 40, minGames: 50, depth: 5, advantageStop: 101 }),
  ];
});

/** The start of the local day holding `now`, as the app computes it. */
function localDayStart(now: number, offset: number): number {
  return Math.floor((now - offset) / DAY) * DAY + offset;
}

const settingsArb: fc.Arbitrary<SessionSettings> = fc.record({
  newPerDay: fc.integer({ min: 0, max: 20 }),
  sessionSize: fc.integer({ min: 1, max: 20 }),
  retention: fc.integer({ min: 80, max: 97 }).map((p) => p / 100),
  dayStartOffset: fc.integer({ min: 0, max: DAY - 1 }),
});

/** Minutes ago (learning steps), hours, or days (reviews). */
const agoArb = fc.oneof(fc.integer({ min: 0, max: 30 * MIN }), fc.integer({ min: 0, max: DAY }), fc.integer({ min: 0, max: 40 * DAY }));

const eventArb = fc.record({
  card: fc.nat(),
  what: fc.constantFrom<(Grade | null)[]>(null, null, 'good', 'good', 'hard', 'again'),
  ago: agoArb,
});

/** A number from a lesson id and a seed, to shuffle lessons reproducibly. */
function mix(id: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 2654435761) >>> 0;
  return h;
}

interface Case {
  rep: Repertoire;
  lessons: Lesson[];
  log: LogEntry[];
  states: Map<PositionKey, CardState>;
  s: SessionSettings;
  now: number;
  dayStart: number;
}

/** A repertoire, its lessons, a random review history over its cards, settings and a moment. */
const caseArb: fc.Arbitrary<Case> = fc
  .record({
    rep: fc.nat({ max: 1 }),
    lessonLength: fc.integer({ min: 1, max: 12 }),
    events: fc.array(eventArb, { maxLength: 120 }),
    s: settingsArb,
    later: fc.integer({ min: 0, max: 10 * DAY }),
    // Sometimes the lessons come in another order, so some must wait for the cards on their line.
    shuffle: fc.option(fc.integer({ min: 1, max: 1_000_000 })),
  })
  .map(({ rep: r, lessonLength, events, s, later, shuffle }) => {
    const rep = reps[r]!;
    const keys = [...rep.cards.keys()].sort();
    const now = t0 + later;
    const log = events.map(({ card, what, ago }): LogEntry => {
      const cardKey = keys[card % keys.length]!;
      return what === null
        ? { v: 1, ts: now - ago, cardKey, move: '', grade: null, assisted: true, flags: ['introduced'], source: 'drill' }
        : { v: 1, ts: now - ago, cardKey, move: '', grade: what, assisted: false, flags: [], source: 'drill' };
    });
    const split = splitLessons(rep, nameAt, lessonLength);
    const lessons = shuffle === null ? split : [...split].sort((a, b) => mix(a.id, shuffle) - mix(b.id, shuffle) || (a.id < b.id ? -1 : 1));
    return { rep, lessons, log, states: replay(log, s), s, now, dayStart: localDayStart(now, s.dayStartOffset) };
  });

function session(c: Case): Item[] {
  return buildSession(c.rep, c.lessons, c.states, c.log, c.s, c.now, c.dayStart);
}

function introducedToday(c: Case): number {
  return new Set(c.log.filter((e) => e.grade === null && e.flags.includes('introduced') && e.ts >= c.dayStart).map((e) => e.cardKey)).size;
}

/** Each item is a line from the start, its steps of yours the repertoire's cards. */
function checkLine(rep: Repertoire, item: Item): void {
  expect(item.steps[0]?.key).toBe(START);
  item.steps.forEach((st, i) => {
    expect(playFromKey(st.key, st.uci)?.to).toBe(item.steps[i + 1]?.key ?? playFromKey(st.key, st.uci)?.to);
    expect(st.mine).toBe(sideToMove(st.key) === item.side);
    if (st.mine) {
      expect(st.accepted).toEqual(rep.cards.get(st.key)!.accepted);
      expect(st.uci).toBe(st.accepted[0]);
    } else {
      expect(st.mode).toBe('auto');
    }
  });
  // An item ends at the last card it asks.
  expect(item.steps.at(-1)!.mode).not.toBe('auto');
}

/** Repertoire order: White first, then the line's uci sequence. */
function inRepertoireOrder(items: readonly Item[]): boolean {
  const line = (i: Item) => `${i.side === 'white' ? 0 : 1} ${i.steps.map((st) => st.uci).join(' ')}`;
  return items.every((item, n) => n === 0 || line(items[n - 1]!) < line(item));
}

const asked = (item: Item) => item.steps.filter((st) => st.mine && st.mode !== 'auto');

describe('buildSession properties', () => {
  it('the generated cases have due reviews, learning cards, new lessons, cut lessons and lessons that wait', () => {
    const seen = { reviews: 0, intros: 0, cut: 0, waited: 0, learning: 0 };
    fc.assert(
      fc.property(caseArb, (c) => {
        const items = session(c);
        if (items.some((i) => i.kind === 'review')) seen.reviews++;
        const intros = items.filter((i) => i.kind === 'lesson-intro');
        if (intros.length > 0) seen.intros++;
        const cut = intros.some((i) => {
          const lesson = c.lessons.find((l) => l.id === i.lessonId)!;
          return i.steps.filter((st) => st.mode === 'new').length < lesson.cards.filter((k) => !c.states.has(k)).length;
        });
        if (cut) seen.cut++;
        // A lesson left out while a later one in the list is introduced.
        const chosen = new Set(intros.map((i) => i.lessonId));
        const lastChosen = Math.max(-1, ...c.lessons.flatMap((l, n) => (chosen.has(l.id) ? [n] : [])));
        const waited = c.lessons.some(
          (l, n) => n < lastChosen && !chosen.has(l.id) && l.cards.some((k) => !c.states.has(k)),
        );
        if (waited) seen.waited++;
        const learning = [...c.states.values()].some((st) => st.fsrs?.state === State.Learning || st.fsrs?.state === State.Relearning);
        if (learning) seen.learning++;
      }),
      { numRuns: 100 },
    );
    expect(seen.reviews).toBeGreaterThan(20);
    expect(seen.intros).toBeGreaterThan(20);
    expect(seen.learning).toBeGreaterThan(20);
    expect(seen.cut).toBeGreaterThan(5);
    expect(seen.waited).toBeGreaterThan(5);
  });

  it('lists reviews, then lesson intros, then each intro again as a quiz', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const items = session(c);
        const kinds = items.map((i) => i.kind).join(' ');
        expect(kinds).toMatch(/^(review ?)*(lesson-intro ?)*(lesson-quiz ?)*$/);
        const intros = items.filter((i) => i.kind === 'lesson-intro');
        const quizzes = items.filter((i) => i.kind === 'lesson-quiz');
        expect(quizzes).toEqual(
          intros.map((i) => ({ ...i, kind: 'lesson-quiz', steps: i.steps.map((st) => (st.mode === 'new' ? { ...st, mode: 'due' } : st)) })),
        );
        for (const item of items) checkLine(c.rep, item);
      }),
      { numRuns: 100 },
    );
  });

  it('asks at most sessionSize due positions, each once, and as many as are due', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const reviews = session(c).filter((i) => i.kind === 'review');
        expect(inRepertoireOrder(reviews)).toBe(true);
        const due = reviews.flatMap((i) => i.steps.filter((st) => st.mode === 'due').map((st) => st.key));
        const dueCards = [...c.rep.cards.keys()].filter((k) => c.states.has(k) && isDue(c.states.get(k)!, c.now, c.s));
        expect(due.length).toBe(Math.min(c.s.sessionSize, dueCards.length));
        // A position counts once (§5.1): no card is asked twice, as due or as check.
        const keys = reviews.flatMap((i) => asked(i).map((st) => st.key));
        expect(new Set(keys).size).toBe(keys.length);
        for (const item of reviews) {
          const steps = item.steps.filter((st) => st.mine);
          const first = steps.findIndex((st) => st.mode === 'due');
          // Moves before the first due card play themselves; cards asked on the way are introduced.
          expect(steps.slice(0, first).every((st) => st.mode === 'auto')).toBe(true);
          for (const st of steps) {
            if (st.mode === 'due') expect(isDue(c.states.get(st.key)!, c.now, c.s)).toBe(true);
            if (st.mode === 'check') expect(c.states.has(st.key)).toBe(true);
            expect(st.mode === 'due' || st.mode === 'check' || st.mode === 'auto').toBe(true);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it('never introduces more than newPerDay cards a day, and only cards not yet introduced', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const intros = session(c).filter((i) => i.kind === 'lesson-intro');
        const fresh = intros.flatMap((i) => i.steps.filter((st) => st.mode === 'new').map((st) => st.key));
        expect(new Set(fresh).size).toBe(fresh.length);
        expect(fresh.every((k) => !c.states.has(k))).toBe(true);
        expect(introducedToday(c) + fresh.length).toBeLessThanOrEqual(Math.max(c.s.newPerDay, introducedToday(c)));
        if (introducedToday(c) >= c.s.newPerDay) expect(fresh).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it('introduces whole lessons in order, waiting for the cards on their line, cutting only on an empty day', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const intros = session(c).filter((i) => i.kind === 'lesson-intro');
        const before = new Set(c.states.keys());
        const order = c.lessons.map((l) => l.id);
        let last = -1;
        intros.forEach((item, n) => {
          const at = order.indexOf(item.lessonId!);
          expect(at).toBeGreaterThan(last);
          last = at;
          const lesson = c.lessons[at]!;
          const fresh = item.steps.filter((st) => st.mode === 'new').map((st) => st.key);
          const owed = lesson.cards.filter((k) => !before.has(k));
          if (fresh.length < owed.length) {
            // The cut: a lesson larger than the whole limit, alone, on a day with no introductions.
            expect(intros).toHaveLength(1);
            expect(introducedToday(c)).toBe(0);
            expect(owed.length).toBeGreaterThan(c.s.newPerDay);
            expect(fresh).toEqual(owed.slice(0, c.s.newPerDay));
          } else {
            expect(fresh).toEqual(owed);
          }
          // Every other card of yours on the line was introduced before, or earlier in this session.
          for (const st of item.steps) if (st.mine && st.mode === 'auto') expect(before.has(st.key)).toBe(true);
          for (const k of fresh) before.add(k);
          expect(n).toBeLessThan(c.lessons.length);
        });
      }),
      { numRuns: 100 },
    );
  });

  it('is deterministic: the same inputs give the same session, whatever the order of the states map', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const reversed = new Map([...c.states].reverse());
        expect(buildSession(c.rep, c.lessons, reversed, c.log, c.s, c.now, c.dayStart)).toEqual(session(c));
        expect(session(c)).toEqual(session(c));
      }),
      { numRuns: 50 },
    );
  });
});

describe('learningItems properties', () => {
  it('gives each learning card fallen due one item ending at it, in repertoire order, leaving out excluded cards', () => {
    fc.assert(
      fc.property(caseArb, fc.array(fc.nat()), (c, picked) => {
        const keys = [...c.rep.cards.keys()].sort();
        const exclude = new Set(picked.map((i) => keys[i % keys.length]!));
        const items = learningItems(c.rep, c.states, c.s, c.now, exclude);
        const expected = keys.filter((k) => {
          const st = c.states.get(k);
          const step = st?.fsrs?.state;
          return !exclude.has(k) && st !== undefined && (step === State.Learning || step === State.Relearning) && isDue(st, c.now, c.s);
        });
        expect(items.map((i) => i.steps.at(-1)!.key).sort()).toEqual(expected);
        expect(inRepertoireOrder(items)).toBe(true);
        for (const item of items) {
          expect(item.kind).toBe('learning');
          checkLine(c.rep, item);
          expect(asked(item)).toEqual([item.steps.at(-1)]);
          expect(item.steps.at(-1)!.mode).toBe('due');
        }
        expect(learningItems(c.rep, new Map([...c.states].reverse()), c.s, c.now, exclude)).toEqual(items);
      }),
      { numRuns: 100 },
    );
  });
});
