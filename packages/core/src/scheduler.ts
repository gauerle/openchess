// ts-fsrs 6 keeps this synchronous API (fsrs, generatorParameters, createEmptyCard) as deprecated;
// it runs the FSRS-6 model with its default weights. The new DefaultScheduler is async and FSRS-7.
import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card as FsrsCard, type FSRS } from 'ts-fsrs';
import type { PositionKey } from './position-key';

export type Grade = 'again' | 'hard' | 'good';

/** One review log entry (DIRECTIVES §10). Append-only; `grade` is `null` only for introductions. */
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
 * state; a later introduction of the same card changes nothing. Graded entries marked assisted are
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
  const state = current ?? { key: e.cardKey, introducedAt: e.ts };
  const card = state.fsrs ?? createEmptyCard(new Date(state.introducedAt));
  const next = schedulerFor(s.retention).next(card, new Date(e.ts), RATING[e.grade]).card;
  states.set(e.cardKey, { ...state, fsrs: next });
}

/** The states after one more log entry. Leaves `states` unchanged. */
export function applyEntry(
  states: ReadonlyMap<PositionKey, CardState>,
  e: LogEntry,
  s: SchedulerSettings,
): Map<PositionKey, CardState> {
  const next = new Map(states);
  step(next, e, s);
  return next;
}

/** Every card's state, rebuilt by replaying the log from the start. */
export function replay(log: readonly LogEntry[], s: SchedulerSettings): Map<PositionKey, CardState> {
  const states = new Map<PositionKey, CardState>();
  for (const e of log) step(states, e, s);
  return states;
}

/**
 * Whether the card should be asked at `now`: always before its first grade; in (re)learning once
 * its step is over; in review once its recall falls below the target retention (§5.3).
 */
export function isDue(state: CardState, now: number, s: SchedulerSettings): boolean {
  const card = state.fsrs;
  if (card === undefined) return true;
  if (card.state === State.Review) return recall(state, now)! < s.retention;
  return now >= card.due.getTime();
}

/**
 * The FSRS recall probability at `now`; `undefined` before the first grade. Recall depends only on
 * the card and the FSRS weights, not on the target retention.
 */
export function recall(state: CardState, now: number): number | undefined {
  if (state.fsrs === undefined) return undefined;
  return schedulerFor(DEFAULT_RETENTION).retrievability(state.fsrs, new Date(now));
}
