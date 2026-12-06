// FSRS-6 is kept on purpose for Phase 2: ts-fsrs 6 keeps this synchronous API (fsrs,
// generatorParameters, createEmptyCard) as deprecated, for compatibility, and runs FSRS-6 with its
// default weights. Its new DefaultScheduler is async and defaults to FSRS-7; moving to FSRS-7 is a
// scheduling change and needs a simulator comparison first (§5, §14).
import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card as FsrsCard, type FSRS } from 'ts-fsrs';
import { forgettingCurve } from 'ts-fsrs/models/fsrs-6';
import type { PositionKey } from './position-key';

export type Grade = 'again' | 'hard' | 'good';

/**
 * One review log entry (DIRECTIVES §10). Append-only; `grade` is `null` only for assisted entries:
 * introductions (flag `introduced`) and edited learned cards shown once (flag `shown`, DIRECTIVES
 * 1.16 §4.2). Other flags: `slip`, `order`.
 */
export interface LogEntry {
  v: 1;
  ts: number;
  cardKey: PositionKey;
  move: string;
  grade: Grade | null;
  assisted: boolean;
  flags: string[];
  source: 'drill';
}

/** A card's state rebuilt from the log: introduced at `introducedAt`, with no FSRS card before its first grade. */
export interface CardState {
  key: PositionKey;
  introducedAt: number;
  fsrs?: FsrsCard;
}

export interface SchedulerSettings {
  retention: number;
  /**
   * Milliseconds after UTC midnight at which your local day starts (04:00 local), e.g. 7 h at
   * UTC−3. Must be in [0, 86_400_000).
   */
  dayStartOffset: number;
}

const DAY_MS = 86_400_000;

function checkSettings(s: SchedulerSettings): void {
  if (!(s.dayStartOffset >= 0 && s.dayStartOffset < DAY_MS)) {
    throw new RangeError(`dayStartOffset must be in [0, ${DAY_MS}), got ${s.dayStartOffset}`);
  }
}

/** A date on the local-day clock: ts-fsrs counts UTC days, so shifting by −offset makes them local days. */
function toLocal(ms: number, offset: number): Date {
  return new Date(ms - offset);
}

/** Moves an FSRS card between real time and the local-day clock (`sign` −1 into it, +1 back). */
function shiftCard(card: FsrsCard, offset: number, sign: 1 | -1): FsrsCard {
  const d = sign * offset;
  const shifted: FsrsCard = { ...card, due: new Date(card.due.getTime() + d) };
  if (card.last_review !== undefined) shifted.last_review = new Date(card.last_review.getTime() + d);
  return shifted;
}

const RATING = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good } as const;

const DEFAULT_RETENTION = 0.9;

const schedulers = new Map<number, FSRS>();

/** The FSRS scheduler for a target retention (Global Constraints: steps 1m, 10m; relearning 10m; no fuzz). */
function schedulerFor(retention: number): FSRS {
  let f = schedulers.get(retention);
  if (f === undefined) {
    f = fsrs(
      generatorParameters({
        request_retention: retention,
        learning_steps: ['1m', '10m'],
        relearning_steps: ['10m'],
        enable_fuzz: false,
        enable_short_term: true,
      }),
    );
    schedulers.set(retention, f);
  }
  return f;
}

/**
 * Applies `e` to `states` in place. An introduction (grade `null`, flag `introduced`) creates the
 * state; a later introduction of the same card changes nothing, and so does any other entry with
 * no grade, such as an edited card shown once (flag `shown`: its schedule is kept, DIRECTIVES 1.16
 * §4.2). Graded entries marked assisted are
 * ignored (only unassisted moves count, §5.1). A graded entry for a card with no introduction
 * starts it at that entry, so no review is dropped.
 */
function step(states: Map<PositionKey, CardState>, e: LogEntry, s: SchedulerSettings): void {
  const current = states.get(e.cardKey);
  if (e.grade === null) {
    if (e.flags.includes('introduced') && current === undefined) {
      states.set(e.cardKey, { key: e.cardKey, introducedAt: e.ts });
    }
    return;
  }
  if (e.assisted) return;
  const lastReview = current?.fsrs?.last_review?.getTime();
  if (lastReview !== undefined && e.ts < lastReview) {
    throw new RangeError("entry older than the card's last review; use appendEntry or replay");
  }
  const state = current ?? { key: e.cardKey, introducedAt: e.ts };
  const off = s.dayStartOffset;
  const card = state.fsrs ? shiftCard(state.fsrs, off, -1) : createEmptyCard(toLocal(state.introducedAt, off));
  const next = schedulerFor(s.retention).next(card, toLocal(e.ts, off), RATING[e.grade]).card;
  states.set(e.cardKey, { ...state, fsrs: shiftCard(next, off, 1) });
}

/**
 * The states after one more log entry, for entries in time order: `e.ts` must not be earlier
 * than any entry already applied. Throws a `RangeError` for a graded entry older than its card's
 * last review; use `appendEntry` (or `replay`) when entries may arrive out of order. Leaves
 * `states` unchanged.
 */
export function applyEntry(
  states: ReadonlyMap<PositionKey, CardState>,
  e: LogEntry,
  s: SchedulerSettings,
): Map<PositionKey, CardState> {
  checkSettings(s);
  const next = new Map(states);
  step(next, e, s);
  return next;
}

/**
 * Every card's state, rebuilt by replaying the log from the start in time order (stable: entries
 * with the same `ts` keep their log order), so entries written out of order never break the
 * schedule (DIRECTIVES 1.7 §5.2). Leaves `log` unchanged.
 */
export function replay(log: readonly LogEntry[], s: SchedulerSettings): Map<PositionKey, CardState> {
  checkSettings(s);
  const states = new Map<PositionKey, CardState>();
  for (const e of [...log].sort((a, b) => a.ts - b.ts)) step(states, e, s);
  return states;
}

/**
 * The states after appending `e` to `log`, always equal to `replay([...log, e], s)`
 * (DIRECTIVES 1.7 §5.2). `states` must be `replay(log, s)`. An entry at or after every entry in
 * `log` is applied directly (an equal ts goes last, as in the stable sort); an earlier one makes
 * a full replay. Leaves `states` and `log` unchanged.
 */
export function appendEntry(
  states: ReadonlyMap<PositionKey, CardState>,
  log: readonly LogEntry[],
  e: LogEntry,
  s: SchedulerSettings,
): Map<PositionKey, CardState> {
  if (log.every((x) => x.ts <= e.ts)) return applyEntry(states, e, s);
  return replay([...log, e], s);
}

/**
 * The start of the local day holding `now` (DIRECTIVES 1.7 §5.2): the last moment at or before
 * `now` that is `dayStartOffset` after a UTC midnight. Throws a `RangeError` unless
 * `dayStartOffset` is in [0, 1 day).
 */
export function localDayStart(now: number, dayStartOffset: number): number {
  checkSettings({ retention: DEFAULT_RETENTION, dayStartOffset });
  return Math.floor((now - dayStartOffset) / DAY_MS) * DAY_MS + dayStartOffset;
}

/** The start of the next local day after `now` (the end of the local day holding `now`). */
function endOfLocalDay(now: number, offset: number): number {
  return localDayStart(now, offset) + DAY_MS;
}

/**
 * Whether the card should be asked at `now`: always before its first grade; in (re)learning once
 * its step is over (`now ≥ due`); in review when its recall will be below the target retention by
 * the end of the local day holding `now` (due today, DIRECTIVES 1.7 §5.2).
 */
export function isDue(state: CardState, now: number, s: SchedulerSettings): boolean {
  checkSettings(s);
  const card = state.fsrs;
  if (card === undefined) return true;
  if (card.state === State.Review) return recall(state, endOfLocalDay(now, s.dayStartOffset))! < s.retention;
  return now >= card.due.getTime();
}

/**
 * The FSRS recall probability at `now`; `undefined` before the first grade. Elapsed time is in
 * fractional days since the last review (not the library's whole-day `retrievability`), through
 * the FSRS-6 forgetting curve with the card's stability and the scheduler's weights. Recall does
 * not depend on the target retention or the local day.
 */
export function recall(state: CardState, now: number): number | undefined {
  const card = state.fsrs;
  if (card === undefined) return undefined;
  const last = card.last_review?.getTime() ?? now;
  const elapsedDays = Math.max(0, now - last) / DAY_MS;
  return forgettingCurve(schedulerFor(DEFAULT_RETENTION).parameters.w, elapsedDays, card.stability);
}
