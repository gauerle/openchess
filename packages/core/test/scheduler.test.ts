import { describe, expect, test } from 'vitest';
import { State } from 'ts-fsrs';
import { Chess } from 'chessops/chess';
import {
  appendEntry,
  applyEntry,
  isDue,
  localDayStart,
  positionKey,
  recall,
  replay,
  type CardState,
  type Grade,
  type LogEntry,
  type PositionKey,
  type SchedulerSettings,
} from '../src/index';

const key: PositionKey = positionKey(Chess.default());
const settings = { retention: 0.9, dayStartOffset: 0 };
const t0 = Date.UTC(2026, 11, 5, 9, 0, 0);
const MINUTE = 60_000;

function intro(ts: number, cardKey: PositionKey = key): LogEntry {
  return { v: 1, ts, cardKey, move: 'e2e4', grade: null, assisted: true, flags: ['introduced'], source: 'drill' };
}

function graded(ts: number, grade: Grade, cardKey: PositionKey = key): LogEntry {
  return { v: 1, ts, cardKey, move: 'e2e4', grade, assisted: false, flags: [], source: 'drill' };
}

describe('scheduler', () => {
  test('an introduced card is due before its first grade', () => {
    const state = replay([intro(t0)], settings).get(key);
    expect(state).toEqual({ key, introducedAt: t0 });
    expect(isDue(state!, t0, settings)).toBe(true);
    expect(recall(state!, t0)).toBeUndefined();
  });

  test('good on a new card waits for the 10-minute step', () => {
    const gradedAt = t0 + MINUTE;
    const state = replay([intro(t0), graded(gradedAt, 'good')], settings).get(key)!;
    expect(isDue(state, gradedAt + 9 * MINUTE, settings)).toBe(false);
    expect(isDue(state, gradedAt + 10 * MINUTE, settings)).toBe(true);
    expect(recall(state, gradedAt)).toBeGreaterThan(0);
  });

  test('again on a review card relearns in 10 minutes', () => {
    // Good, Good 10 minutes later: the card leaves the learning steps.
    const learnt = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const review = replay(learnt, settings).get(key)!;
    expect(review.fsrs!.state).toBe(State.Review);

    const failedAt = review.fsrs!.due.getTime();
    expect(isDue(review, failedAt, settings)).toBe(true);
    const relearning = replay([...learnt, graded(failedAt, 'again')], settings).get(key)!;
    expect(relearning.fsrs!.state).toBe(State.Relearning);
    expect(isDue(relearning, failedAt + 9 * MINUTE, settings)).toBe(false);
    expect(isDue(relearning, failedAt + 10 * MINUTE, settings)).toBe(true);
  });

  test('higher retention gives a shorter review interval', () => {
    const log = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const at90 = replay(log, { retention: 0.9, dayStartOffset: 0 }).get(key)!.fsrs!;
    const at95 = replay(log, { retention: 0.95, dayStartOffset: 0 }).get(key)!.fsrs!;
    expect(at90.state).toBe(State.Review);
    expect(at95.state).toBe(State.Review);
    expect(at95.due.getTime()).toBeLessThan(at90.due.getTime());
  });

  test('a graded entry marked assisted is ignored', () => {
    const assisted: LogEntry = { ...graded(t0 + MINUTE, 'good'), assisted: true };
    expect(replay([intro(t0), assisted], settings)).toEqual(replay([intro(t0)], settings));
  });

  test('a shown entry (an edited card shown once, DIRECTIVES 1.16) keeps the card\'s schedule', () => {
    const shown = (ts: number): LogEntry => ({ ...intro(ts), flags: ['shown'] });
    const learnt = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const later = t0 + 2 * 24 * 60 * MINUTE;
    const states = replay(learnt, settings);
    expect(replay([...learnt, shown(later)], settings)).toEqual(states);
    expect(applyEntry(states, shown(later), settings)).toEqual(states);
    // Before its first grade, and for a card with no state: nothing changes, nothing is created.
    expect(replay([intro(t0), shown(t0 + MINUTE)], settings)).toEqual(replay([intro(t0)], settings));
    expect(replay([shown(t0)], settings)).toEqual(new Map());
    // A shown entry between two reviews: the second review goes on from the first.
    const review = graded(later + MINUTE, 'good');
    expect(replay([...learnt, shown(later), review], settings)).toEqual(replay([...learnt, review], settings));
  });

  test('a graded entry for a card never introduced starts the card at that entry', () => {
    const state = replay([graded(t0, 'good')], settings).get(key)!;
    expect(state.introducedAt).toBe(t0);
    expect(state.fsrs!.state).toBe(State.Learning);
  });

  test('an entry a day older than the last review is replayed in time order instead of throwing', () => {
    const DAY = 24 * 60 * MINUTE;
    const late = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const old = graded(t0 - DAY, 'again');
    expect(() => replay([...late, old], settings)).not.toThrow();
    expect(replay([...late, old], settings)).toEqual(replay([old, ...late], settings));
  });

  describe('local day', () => {
    const HOUR = 60 * MINUTE;
    const DAY = 24 * HOUR;
    const day0 = Date.UTC(2026, 11, 5);

    /** Days between the review and the due date after Good, then Good 10 minutes later. */
    function intervalDays(start: number, dayStartOffset: number): number {
      const log = [intro(start), graded(start, 'good'), graded(start + 10 * MINUTE, 'good')];
      const card = replay(log, { retention: 0.9, dayStartOffset }).get(key)!.fsrs!;
      expect(card.state).toBe(State.Review);
      expect(card.last_review!.getTime()).toBe(start + 10 * MINUTE);
      return (card.due.getTime() - card.last_review!.getTime()) / DAY;
    }

    test('with offset 0 a session crossing UTC midnight counts as two days', () => {
      expect(intervalDays(day0 + 20 * HOUR, 0)).toBe(2);
      expect(intervalDays(day0 + 23 * HOUR + 55 * MINUTE, 0)).toBe(7);
    });

    test('with the local day starting at 07:00 UTC both sessions fall in one day and give the same interval', () => {
      const offset = 7 * HOUR;
      const before = intervalDays(day0 + 22 * HOUR + 55 * MINUTE, offset);
      const across = intervalDays(day0 + 23 * HOUR + 55 * MINUTE, offset);
      expect(across).toBe(before);
      expect(across).toBe(2);
    });

    test('a day start offset outside one day is a RangeError', () => {
      for (const dayStartOffset of [-1, DAY, Number.NaN]) {
        const s = { retention: 0.9, dayStartOffset };
        expect(() => replay([intro(t0)], s)).toThrow(RangeError);
        expect(() => applyEntry(new Map(), intro(t0), s)).toThrow(RangeError);
        expect(() => isDue({ key, introducedAt: t0 }, t0, s)).toThrow(RangeError);
      }
      expect(() => replay([intro(t0)], { retention: 0.9, dayStartOffset: DAY - 1 })).not.toThrow();
      for (const dayStartOffset of [-1, DAY, Number.NaN]) expect(() => localDayStart(t0, dayStartOffset)).toThrow(RangeError);
    });

    test('localDayStart is the start of the local day holding now', () => {
      const offset = 7 * HOUR;
      // 07:00 UTC opens the day; until then it is still the day before.
      expect(localDayStart(day0 + 7 * HOUR, offset)).toBe(day0 + 7 * HOUR);
      expect(localDayStart(day0 + 12 * HOUR, offset)).toBe(day0 + 7 * HOUR);
      expect(localDayStart(day0 + 7 * HOUR - 1, offset)).toBe(day0 - DAY + 7 * HOUR);
      expect(localDayStart(day0 + DAY + 6 * HOUR, offset)).toBe(day0 + 7 * HOUR);
      expect(localDayStart(day0, 0)).toBe(day0);
      expect(localDayStart(day0 + DAY - 1, 0)).toBe(day0);
    });
  });

  test('recall falls within the day, and is 0.9 after the card\'s stability in fractional days', () => {
    const DAY = 24 * 60 * MINUTE;
    const log = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const state = replay(log, settings).get(key)!;
    const last = state.fsrs!.last_review!.getTime();
    expect(recall(state, last)).toBe(1);
    expect(recall(state, last + 6 * 60 * MINUTE)!).toBeLessThan(1);
    expect(recall(state, last + 12 * 60 * MINUTE)!).toBeLessThan(recall(state, last + 6 * 60 * MINUTE)!);
    expect(recall(state, last + state.fsrs!.stability * DAY)).toBeCloseTo(0.9, 10);
  });

  describe('due today', () => {
    const HOUR = 60 * MINUTE;
    const DAY = 24 * HOUR;
    const offset = 7 * HOUR; // local day from 04:00 at UTC−3
    const local = { retention: 0.9, dayStartOffset: offset };
    const day0 = Date.UTC(2026, 11, 6) + offset; // start of a local day
    /** `hour` o'clock local time on local day `d` (the local day starts at 04:00). */
    const at = (d: number, hour: number) => day0 + d * DAY + (hour - 4) * HOUR;
    const localDay = (ms: number) => Math.floor((ms - day0) / DAY);

    function learnt(ts: number): LogEntry[] {
      return [intro(ts), graded(ts, 'good'), graded(ts + 10 * MINUTE, 'good')];
    }

    /** The first local day after `from` whose 08:00 session finds the card due. */
    function firstDueDay(state: CardState, from: number, s: SchedulerSettings): number {
      let d = from + 1;
      while (!isDue(state, at(d, 8), s)) d += 1;
      return d;
    }

    test('along a chain of Good reviews the card is due on the local day of its FSRS due date', () => {
      const log = learnt(at(0, 8));
      const dueDays: number[] = [];
      let day = 0;
      for (let review = 0; review < 6; review++) {
        const state = replay(log, local).get(key)!;
        day = firstDueDay(state, day, local);
        expect(day).toBe(localDay(state.fsrs!.due.getTime()));
        dueDays.push(day);
        log.push(graded(at(day, 8), 'good'));
      }
      expect(dueDays[0]).toBe(2);
    });

    test('a card reviewed at 20:00 is due in an 08:00 session on its due day', () => {
      const state = replay(learnt(at(0, 20) - 10 * MINUTE), local).get(key)!;
      const dueDay = localDay(state.fsrs!.due.getTime());
      expect(isDue(state, at(dueDay, 8), local)).toBe(true);
      expect(isDue(state, at(dueDay - 1, 8), local)).toBe(false);
    });

    test('a higher retention makes a review card due earlier', () => {
      const state = replay(learnt(at(0, 8)), local).get(key)!;
      const at95 = firstDueDay(state, 0, { ...local, retention: 0.95 });
      const at90 = firstDueDay(state, 0, local);
      expect(at95).toBeLessThan(at90);
    });

    test('due means recall at the end of the local day strictly below the retention', () => {
      const state = replay(learnt(at(0, 8)), local).get(key)!;
      const now = at(1, 8);
      const endOfDay = day0 + 2 * DAY;
      const r = recall(state, endOfDay)!;
      expect(isDue(state, now, { ...local, retention: r })).toBe(false);
      expect(isDue(state, now, { ...local, retention: r + 1e-9 })).toBe(true);
      // The local day holding a session at exactly 04:00 ends a full day later.
      expect(isDue(state, day0 + DAY, { ...local, retention: recall(state, day0 + 2 * DAY)! })).toBe(false);
    });
  });

  test('hard on a new card waits 5.5 minutes', () => {
    const state = replay([intro(t0), graded(t0, 'hard')], settings).get(key)!;
    expect(isDue(state, t0 + 5.5 * MINUTE - 1, settings)).toBe(false);
    expect(isDue(state, t0 + 5.5 * MINUTE, settings)).toBe(true);
  });

  test('again on a new card waits 1 minute', () => {
    const state = replay([intro(t0), graded(t0, 'again')], settings).get(key)!;
    expect(isDue(state, t0 + MINUTE - 1, settings)).toBe(false);
    expect(isDue(state, t0 + MINUTE, settings)).toBe(true);
  });

  test('a second introduction of the same card changes nothing', () => {
    const log = [intro(t0), graded(t0, 'good')];
    expect(replay([...log, intro(t0 + MINUTE)], settings)).toEqual(replay(log, settings));
  });

  test('an entry with no grade and no introduced flag is ignored', () => {
    const plain: LogEntry = { ...intro(t0 + MINUTE), flags: [] };
    expect(replay([plain], settings).size).toBe(0);
    expect(replay([intro(t0), plain], settings)).toEqual(replay([intro(t0)], settings));
  });

  test('replay leaves the log entries unchanged', () => {
    const log = [graded(t0 + MINUTE, 'good'), intro(t0), graded(t0 - 24 * 60 * MINUTE, 'again')];
    const copy = structuredClone(log);
    replay(log, settings);
    expect(log).toEqual(copy);
  });

  test('applyEntry rejects an entry older than the card\'s last review with a RangeError', () => {
    const states = replay([intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')], settings);
    const message = "entry older than the card's last review; use appendEntry or replay";
    // A day older (ts-fsrs would throw its own error) and a minute older (ts-fsrs would accept it).
    expect(() => applyEntry(states, graded(t0 - 24 * 60 * MINUTE, 'again'), settings)).toThrow(new RangeError(message));
    expect(() => applyEntry(states, graded(t0 + 9 * MINUTE, 'again'), settings)).toThrow(new RangeError(message));
    // Same moment as the last review, and entries that do not touch FSRS, are fine.
    expect(() => applyEntry(states, graded(t0 + 10 * MINUTE, 'good'), settings)).not.toThrow();
    expect(() => applyEntry(states, intro(t0 - MINUTE), settings)).not.toThrow();
  });

  test('appendEntry places an entry older than the last review in time order', () => {
    const log = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const old = graded(t0 - 24 * 60 * MINUTE, 'again');
    expect(appendEntry(replay(log, settings), log, old, settings)).toEqual(replay([...log, old], settings));
    const next = graded(t0 + 3 * 24 * 60 * MINUTE, 'good');
    expect(appendEntry(replay(log, settings), log, next, settings)).toEqual(replay([...log, next], settings));
  });
});
