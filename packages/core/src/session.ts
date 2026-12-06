import { Chess } from 'chessops/chess';
import { State } from 'ts-fsrs';
import type { Lesson } from './lessons';
import { sideToMove } from './opening-data';
import { positionKey, type PositionKey } from './position-key';
import { playFromKey, type Card, type Repertoire } from './repertoire';
import type { Item, ItemStep, StepMode } from './runner';
import { isDue, localDayStart, type CardState, type LogEntry, type SchedulerSettings } from './scheduler';

export interface SessionSettings extends SchedulerSettings {
  /** Daily new cards (§5.3). */
  newPerDay: number;
  /** Due positions per session, each counted once (§5.1, §5.3). */
  sessionSize: number;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Repertoire order: White first, then the line's uci sequence (a line before the lines it leads to). */
function compareLines(a: { side: string; ucis: readonly string[] }, b: { side: string; ucis: readonly string[] }): number {
  if (a.side !== b.side) return a.side === 'white' ? -1 : 1;
  for (let i = 0; i < Math.min(a.ucis.length, b.ucis.length); i++) {
    const c = compare(a.ucis[i]!, b.ucis[i]!);
    if (c !== 0) return c;
  }
  return a.ucis.length - b.ucis.length;
}

const cardLine = (card: Card) => ({ side: card.side, ucis: [...card.path.map((m) => m.uci), card.accepted[0]!] });

/** Repertoire order of cards: White first, then the line from the start through the card's first accepted move. */
export function compareCards(a: Card, b: Card): number {
  return compareLines(cardLine(a), cardLine(b));
}

const itemLine = (item: Item) => ({ side: item.side, ucis: item.steps.map((st) => st.uci) });

const START = positionKey(Chess.default());

const DAY_MS = 86_400_000;

/**
 * The steps of the line from the start to `card` (its `path`), the card's own position last, played
 * with its first accepted move. `mode` gives the mode of each card of yours on the line; the
 * opponent's steps are `auto` (on a path each of your positions is a card, so the fallback for one
 * that is not, `auto` with the path's move, never applies to a repertoire's own paths).
 */
function lineSteps(rep: Repertoire, card: Card, mode: (c: Card) => StepMode): ItemStep[] {
  const steps: ItemStep[] = [];
  let key = START;
  for (const [i, uci] of [...card.path.map((m) => m.uci), card.accepted[0]!].entries()) {
    const played = playFromKey(key, uci);
    if (played === undefined) throw new RangeError(`the path of card ${card.key} does not replay at ply ${i}`);
    const mine = sideToMove(key) === card.side;
    const here = mine ? rep.cards.get(key) : undefined;
    steps.push({
      key,
      uci: played.uci,
      san: played.san,
      mine,
      mode: here ? mode(here) : 'auto',
      accepted: here ? [...here.accepted] : mine ? [played.uci] : [],
    });
    key = played.to;
  }
  return steps;
}

/**
 * Due reviews: of the introduced cards that are due, the `sessionSize` with the highest reach, ties
 * in repertoire order (until the priority score and compression of Phase 3; DIRECTIVES 1.9 §5.3). The deepest card not yet covered makes an item
 * of its line: the due cards on it are `due` (and covered), introduced cards between its first and
 * last due card are `check`, everything else plays itself, so a card is asked once per session.
 * On equal depth, the card earlier in repertoire order goes first. Items in repertoire order.
 * Cards in `shown` (shown in this session after an edit) are never asked: they are not due here
 * and play themselves on other lines; they stay due for the next session (DIRECTIVES 1.17 §5).
 */
function reviewItems(
  rep: Repertoire,
  states: ReadonlyMap<PositionKey, CardState>,
  s: SessionSettings,
  now: number,
  shown: ReadonlySet<PositionKey>,
): Item[] {
  const due = [...rep.cards.values()]
    .filter((c) => {
      const state = states.get(c.key);
      return state !== undefined && !shown.has(c.key) && isDue(state, now, s);
    })
    .sort((a, b) => b.reach - a.reach || compareCards(a, b))
    .slice(0, s.sessionSize);
  const dueKeys = new Set(due.map((c) => c.key));
  const covered = new Set<PositionKey>();
  const items: Item[] = [];
  for (const card of [...due].sort((a, b) => b.path.length - a.path.length || compareCards(a, b))) {
    if (covered.has(card.key)) continue;
    const keys = lineSteps(rep, card, () => 'auto').filter((st) => st.mine).map((st) => st.key);
    const first = keys.findIndex((k) => dueKeys.has(k) && !covered.has(k));
    const steps = lineSteps(rep, card, (c) => {
      if (covered.has(c.key) || keys.indexOf(c.key) < first) return 'auto';
      if (dueKeys.has(c.key)) return 'due';
      return states.has(c.key) && !shown.has(c.key) ? 'check' : 'auto';
    });
    for (const st of steps) if (st.mode === 'due') covered.add(st.key);
    items.push({ kind: 'review', side: card.side, steps });
  }
  return items.sort((a, b) => compareLines(itemLine(a), itemLine(b)));
}

/**
 * Show items (DIRECTIVES 1.16 §4.2, "when you change the move of a card you've already learned"):
 * a learned card (one with a state) is shown once with its first accepted move when that move
 * differs from the move of its latest `introduced` or `shown` entry (the move it was learned or
 * last shown with) and its accepted moves were changed by an edit after its last log entry
 * (`edits` gives the time of each position's last edit). So "Also accept", removing a second
 * accepted move, or a change that is undone shows nothing; a card with no such entry counts as
 * changed. The line plays itself to the card, whose step is `new` (the runner logs it with flag
 * `shown`, which keeps the schedule). Once shown, its last log entry is after the edit and its
 * last shown move is the new one, so it is not shown again. They do not count toward the session
 * size, and there are at most `sessionSize` of them: the most reached, ties in repertoire order,
 * presented in repertoire order.
 */
function showItems(
  rep: Repertoire,
  states: ReadonlyMap<PositionKey, CardState>,
  log: readonly LogEntry[],
  s: SessionSettings,
  edits: ReadonlyMap<PositionKey, number>,
): Item[] {
  if (edits.size === 0) return [];
  const last = new Map<PositionKey, number>();
  /** The move of each card's latest `introduced` or `shown` entry (time order; on equal ts, log order). */
  const taught = new Map<PositionKey, { ts: number; move: string }>();
  for (const e of log) {
    last.set(e.cardKey, Math.max(last.get(e.cardKey) ?? -Infinity, e.ts));
    if (e.grade !== null || !(e.flags.includes('introduced') || e.flags.includes('shown'))) continue;
    const before = taught.get(e.cardKey);
    if (before === undefined || e.ts >= before.ts) taught.set(e.cardKey, { ts: e.ts, move: e.move });
  }
  return [...edits]
    .flatMap(([key, editedAt]) => {
      const card = rep.cards.get(key);
      const lastTs = last.get(key);
      if (!card || !states.has(key) || lastTs === undefined || !(editedAt > lastTs)) return [];
      return taught.get(key)?.move === card.accepted[0] ? [] : [card];
    })
    .sort((a, b) => b.reach - a.reach || compareCards(a, b))
    .slice(0, s.sessionSize)
    .sort(compareCards)
    .map((card) => ({ kind: 'show', side: card.side, steps: lineSteps(rep, card, (c) => (c.key === card.key ? 'new' : 'auto')) }));
}

/** Cards introduced in the local day starting at `dayStart`, each counted once. */
function introducedOn(log: readonly LogEntry[], dayStart: number): number {
  const keys = new Set<PositionKey>();
  for (const e of log) {
    if (e.grade === null && e.flags.includes('introduced') && e.ts >= dayStart && e.ts < dayStart + DAY_MS) {
      keys.add(e.cardKey);
    }
  }
  return keys.size;
}

/**
 * New cards left today: `newPerDay` less the cards introduced in the local day holding `now`
 * (entries with grade `null` and flag `introduced`, each card once; a `shown` entry is not an
 * introduction), never below 0. The new cards the next session would introduce can be fewer:
 * count the `new` steps of its `lesson-intro` items. Throws a
 * `RangeError` for settings `buildSession` rejects.
 */
export function newCardsLeft(log: readonly LogEntry[], s: SessionSettings, now: number): number {
  checkSession(s);
  return Math.max(0, s.newPerDay - introducedOn(log, localDayStart(now, s.dayStartOffset)));
}

/** Throws a `RangeError` unless `newPerDay` is a whole number ≥ 0, `sessionSize` one ≥ 1, and the day offset is valid. */
function checkSession(s: SessionSettings): void {
  if (!Number.isInteger(s.newPerDay) || s.newPerDay < 0) {
    throw new RangeError(`newPerDay must be a whole number from 0, got ${s.newPerDay}`);
  }
  if (!Number.isInteger(s.sessionSize) || s.sessionSize < 1) {
    throw new RangeError(`sessionSize must be a whole number from 1, got ${s.sessionSize}`);
  }
  localDayStart(0, s.dayStartOffset);
}

/**
 * New lessons, in the order given, within `newCardsLeft` (the local day's introductions counted):
 * an intro item for each (its new cards `new`), then a quiz item for each (the same steps, `due`).
 * Only cards not yet introduced are new, and only they count. A lesson waits (is skipped) while
 * its line holds a card of yours not yet introduced; cards of lessons already chosen count as
 * introduced. Whole lessons are taken while they fit; the first that does not fit ends the list
 * (DIRECTIVES 1.9 §5.3), except that on a day with no introductions yet a lesson larger than the
 * whole limit is cut to its first `newPerDay` new cards. An intro item ends at its last new card.
 */
function lessonItems(
  rep: Repertoire,
  lessons: readonly Lesson[],
  states: ReadonlyMap<PositionKey, CardState>,
  log: readonly LogEntry[],
  s: SessionSettings,
  now: number,
): Item[] {
  let left = newCardsLeft(log, s, now);
  /** Nothing was introduced today: the cut below may apply. */
  const emptyDay = left === s.newPerDay;
  const chosen = new Set<PositionKey>();
  /** Cards introduced before, or in a lesson chosen for this session. */
  const known = (k: PositionKey) => states.has(k) || chosen.has(k);
  const intros: Item[] = [];
  for (const lesson of lessons) {
    if (left <= 0) break;
    // A lesson rebuilt after a settings change may hold cards already introduced: only its new
    // cards are introduced, and only they count toward the limit.
    let cards = lesson.cards.filter((k) => !known(k));
    if (cards.length === 0) continue;
    const line = (last: PositionKey) => {
      const fresh = new Set(cards);
      return lineSteps(rep, rep.cards.get(last)!, (c) => (fresh.has(c.key) ? 'new' : 'auto'));
    };
    // Lessons wait while their line holds a card of yours not yet introduced.
    if (line(cards.at(-1)!).some((st) => st.mine && st.mode === 'auto' && !known(st.key))) continue;
    if (cards.length > left) {
      // Whole lessons while they fit; one larger than the whole limit is cut on an empty day.
      if (!emptyDay || chosen.size > 0) break;
      cards = cards.slice(0, left);
    }
    left -= cards.length;
    for (const k of cards) chosen.add(k);
    intros.push({ kind: 'lesson-intro', side: lesson.side, steps: line(cards.at(-1)!), lessonId: lesson.id });
  }
  const quizzes = intros.map((intro): Item => ({
    ...intro,
    kind: 'lesson-quiz',
    steps: intro.steps.map((st) => (st.mode === 'new' ? { ...st, mode: 'due' } : st)),
  }));
  return [...intros, ...quizzes];
}

/**
 * The session's items (DIRECTIVES §5.3): edited learned cards shown once (`show`, DIRECTIVES 1.16
 * §4.2; see `showItems`), due reviews in repertoire order (a card shown here is not asked in
 * this session, 1.17), then lesson introductions, then lesson
 * quizzes. Retries of failed cards and `learningItems` come after them, from the caller. `states`
 * must be `replay(log, s)`; `dayStart` is the start of the local day holding `now` for
 * `s.dayStartOffset` (DIRECTIVES 1.7 §5.2); `edits` gives, by position, when its accepted moves
 * were last changed by an edit (accepted entries with source `edited`). Lesson ids are not
 * stored: lessons are matched to the log only through their cards.
 *
 * Throws a `RangeError` unless `newPerDay` is a whole number ≥ 0 and `sessionSize` one ≥ 1, when
 * `dayStartOffset` is not in [0, 1 day), or when `dayStart` is not `localDayStart(now, dayStartOffset)`.
 */
export function buildSession(
  rep: Repertoire,
  lessons: readonly Lesson[],
  states: ReadonlyMap<PositionKey, CardState>,
  log: readonly LogEntry[],
  s: SessionSettings,
  now: number,
  dayStart: number,
  edits: ReadonlyMap<PositionKey, number> = new Map(),
): Item[] {
  checkSession(s);
  const expected = localDayStart(now, s.dayStartOffset);
  if (dayStart !== expected) {
    throw new RangeError(`dayStart ${dayStart} is not the start of the local day holding ${now} (${expected})`);
  }
  const shows = showItems(rep, states, log, s, edits);
  const shown = new Set(shows.map((item) => item.steps.at(-1)!.key));
  return [...shows, ...reviewItems(rep, states, s, now, shown), ...lessonItems(rep, lessons, states, log, s, now)];
}

/**
 * Cards in a learning or relearning step that has fallen due at `now`, each as a one-card item
 * (kind `learning`): the line from the start plays itself up to the card, which is asked (`due`).
 * Cards never graded are left out (their lesson quiz asks them), and so are cards in `exclude`
 * (already waiting in the session). Repertoire order. Throws a `RangeError` for settings
 * `buildSession` rejects.
 */
export function learningItems(
  rep: Repertoire,
  states: ReadonlyMap<PositionKey, CardState>,
  s: SessionSettings,
  now: number,
  exclude: ReadonlySet<PositionKey>,
): Item[] {
  checkSession(s);
  return [...rep.cards.values()]
    .filter((c) => {
      const state = states.get(c.key);
      const step = state?.fsrs?.state;
      return (
        !exclude.has(c.key) &&
        state !== undefined &&
        (step === State.Learning || step === State.Relearning) &&
        isDue(state, now, s)
      );
    })
    .sort(compareCards)
    .map((card) => ({ kind: 'learning', side: card.side, steps: lineSteps(rep, card, (c) => (c.key === card.key ? 'due' : 'auto')) }));
}

/**
 * A retry of a card failed this session (DIRECTIVES §5.1: retried later in the session, not
 * recorded): the line from the start plays itself up to the card, which is asked (`due`); kind
 * `retry`, so the runner logs nothing for it. `undefined` when `key` is not a card of `rep`.
 */
export function retryItem(rep: Repertoire, key: PositionKey): Item | undefined {
  const card = rep.cards.get(key);
  if (card === undefined) return undefined;
  return { kind: 'retry', side: card.side, steps: lineSteps(rep, card, (c) => (c.key === key ? 'due' : 'auto')) };
}
