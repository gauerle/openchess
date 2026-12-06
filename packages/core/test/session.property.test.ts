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
  newCardsLeft,
  positionKey,
  replay,
  sideToMove,
  splitLessons,
  type AcceptedEntry,
  type Card,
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

/** Minutes (learning steps), hours, or days to weeks (reviews). */
const gapArb = fc.oneof(
  fc.integer({ min: 0, max: 30 * MIN }),
  fc.integer({ min: 30 * MIN, max: DAY }),
  fc.integer({ min: DAY, max: 21 * DAY }),
);

/** One card's history: an introduction, then 1–6 grades `gap` apart, the last `lead` before now. */
const historyArb = fc.record({
  card: fc.nat(),
  lead: gapArb,
  grades: fc.array(fc.record({ grade: fc.constantFrom<Grade[]>('good', 'good', 'hard', 'again'), gap: gapArb }), {
    minLength: 1,
    maxLength: 6,
  }),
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
    // Few cards (days with no introduction yet, so lessons get cut) or many (long lines to check).
    histories: fc.oneof(fc.array(historyArb, { maxLength: 10 }), fc.array(historyArb, { maxLength: 80, size: 'max' })),
    s: settingsArb,
    later: fc.integer({ min: 0, max: 10 * DAY }),
    // Sometimes the lessons come in another order, so some must wait for the cards on their line.
    shuffle: fc.option(fc.integer({ min: 1, max: 1_000_000 })),
  })
  .map(({ rep: r, lessonLength, histories, s, later, shuffle }) => {
    const rep = reps[r]!;
    const keys = [...rep.cards.keys()].sort();
    const now = t0 + later;
    const log: LogEntry[] = [];
    const seen = new Set<PositionKey>();
    for (const { card, lead, grades } of histories) {
      const cardKey = keys[card % keys.length]!;
      if (seen.has(cardKey)) continue;
      seen.add(cardKey);
      let ts = now - lead - grades.reduce((sum, g) => sum + g.gap, 0);
      log.push({ v: 1, ts, cardKey, move: '', grade: null, assisted: true, flags: ['introduced'], source: 'drill' });
      for (const { grade, gap } of grades) {
        ts += gap;
        log.push({ v: 1, ts, cardKey, move: '', grade, assisted: false, flags: [], source: 'drill' });
      }
    }
    const split = splitLessons(rep, nameAt, lessonLength);
    const lessons = shuffle === null ? split : [...split].sort((a, b) => mix(a.id, shuffle) - mix(b.id, shuffle) || (a.id < b.id ? -1 : 1));
    return { rep, lessons, log, states: replay(log, s), s, now, dayStart: localDayStart(now, s.dayStartOffset) };
  });

function session(c: Case): Item[] {
  return buildSession(c.rep, c.lessons, c.states, c.log, c.s, c.now, c.dayStart);
}

function introducedToday(c: Case): number {
  const today = c.log.filter((e) => e.grade === null && e.flags.includes('introduced') && e.ts >= c.dayStart && e.ts < c.dayStart + DAY);
  return new Set(today.map((e) => e.cardKey)).size;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Repertoire order of cards: White first, then the uci sequence of the path and the card's move. */
function compareCards(a: Card, b: Card): number {
  if (a.side !== b.side) return a.side === 'white' ? -1 : 1;
  const x = [...a.path.map((m) => m.uci), a.accepted[0]!];
  const y = [...b.path.map((m) => m.uci), b.accepted[0]!];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return compare(x[i]!, y[i]!);
  return x.length - y.length;
}

/** Your cards on the line to `card`, the card included. */
function cardsOnLine(rep: Repertoire, card: Card): PositionKey[] {
  const keys: PositionKey[] = [];
  let key = START;
  for (const m of card.path) {
    if (sideToMove(key) === card.side && rep.cards.has(key)) keys.push(key);
    key = playFromKey(key, m.uci)!.to;
  }
  return [...keys, card.key];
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
  it('the generated cases reach every kind of card and item the properties below check', () => {
    const seen = { reviews: 0, intros: 0, cut: 0, waited: 0, learning: 0, reviewDue: 0, relearning: 0, check: 0, learningItems: 0, partly: 0, capped: 0 };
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
        const inRep = [...c.rep.cards.keys()].flatMap((k) => (c.states.has(k) ? [c.states.get(k)!] : []));
        if (inRep.some((st) => st.fsrs?.state === State.Review && isDue(st, c.now, c.s))) seen.reviewDue++;
        if (inRep.some((st) => st.fsrs?.state === State.Relearning)) seen.relearning++;
        if (items.some((i) => i.steps.some((st) => st.mode === 'check'))) seen.check++;
        if (learningItems(c.rep, c.states, c.s, c.now, new Set()).length > 0) seen.learningItems++;
        const partly = intros.some((i) => c.lessons.find((l) => l.id === i.lessonId)!.cards.some((k) => c.states.has(k)));
        if (partly) seen.partly++;
        if (items.filter((i) => i.kind === 'review').flatMap((i) => i.steps.filter((st) => st.mode === 'due')).length === c.s.sessionSize) {
          seen.capped++;
        }
      }),
      { numRuns: 100 },
    );
    expect(seen.reviews).toBeGreaterThan(20);
    expect(seen.intros).toBeGreaterThan(20);
    expect(seen.learning).toBeGreaterThan(20);
    expect(seen.cut).toBeGreaterThan(3);
    expect(seen.waited).toBeGreaterThan(5);
    expect(seen.reviewDue).toBeGreaterThan(10);
    expect(seen.relearning).toBeGreaterThan(10);
    expect(seen.check).toBeGreaterThan(2);
    expect(seen.learningItems).toBeGreaterThan(5);
    expect(seen.partly).toBeGreaterThan(5);
    expect(seen.capped).toBeGreaterThan(5);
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

  it('asks the sessionSize most reached due positions, each once', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const reviews = session(c).filter((i) => i.kind === 'review');
        expect(inRepertoireOrder(reviews)).toBe(true);
        const due = reviews.flatMap((i) => i.steps.filter((st) => st.mode === 'due').map((st) => st.key));
        // The most reached due cards, ties in repertoire order (DIRECTIVES 1.9 §5.3).
        const expected = [...c.rep.cards.values()]
          .filter((card) => c.states.has(card.key) && isDue(c.states.get(card.key)!, c.now, c.s))
          .sort((a, b) => b.reach - a.reach || compareCards(a, b))
          .slice(0, c.s.sessionSize)
          .map((card) => card.key);
        expect(new Set(due)).toEqual(new Set(expected));
        expect(due.length).toBe(expected.length);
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

  it('is deterministic: the same inputs give the same session, whatever the order of the cards and states maps', () => {
    fc.assert(
      fc.property(caseArb, fc.integer({ min: 1, max: 1_000_000 }), (c, seed) => {
        const shuffled = (keys: Iterable<PositionKey>) => [...keys].sort((a, b) => mix(a, seed) - mix(b, seed) || compare(a, b));
        const rep: Repertoire = { ...c.rep, cards: new Map(shuffled(c.rep.cards.keys()).map((k) => [k, c.rep.cards.get(k)!])) };
        const states = new Map(shuffled(c.states.keys()).map((k) => [k, c.states.get(k)!]));
        expect(buildSession(rep, c.lessons, states, c.log, c.s, c.now, c.dayStart)).toEqual(session(c));
        expect(learningItems(rep, states, c.s, c.now, new Set())).toEqual(learningItems(c.rep, c.states, c.s, c.now, new Set()));
        expect(session(c)).toEqual(session(c));
      }),
      { numRuns: 50 },
    );
  });

  it('stops at the first lesson that is neither introduced nor waiting and does not fit what is left', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const intros = session(c).filter((i) => i.kind === 'lesson-intro');
        const fresh = new Map(intros.map((i) => [i.lessonId!, i.steps.filter((st) => st.mode === 'new').map((st) => st.key)]));
        const known = new Set(c.states.keys());
        let left = newCardsLeft(c.log, c.s, c.now);
        let stopped = false;
        for (const lesson of c.lessons) {
          const taken = fresh.get(lesson.id);
          if (taken) {
            // Nothing is taken after the lesson that ended the day's new material.
            expect(stopped).toBe(false);
            for (const k of taken) known.add(k);
            left -= taken.length;
            continue;
          }
          if (stopped) continue;
          const owed = lesson.cards.filter((k) => !known.has(k));
          if (owed.length === 0) continue;
          const waiting = cardsOnLine(c.rep, c.rep.cards.get(owed.at(-1)!)!).some((k) => !owed.includes(k) && !known.has(k));
          if (waiting) continue;
          // The first lesson left out that is neither introduced nor waiting does not fit.
          expect(left === 0 || owed.length > left).toBe(true);
          stopped = true;
        }
        expect(left).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 },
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
