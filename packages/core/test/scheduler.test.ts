import { describe, expect, test } from 'vitest';
import { State } from 'ts-fsrs';
import { Chess } from 'chessops/chess';
import { isDue, positionKey, recall, replay, type Grade, type LogEntry, type PositionKey } from '../src/index';

const key: PositionKey = positionKey(Chess.default());
const settings = { retention: 0.9 };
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
    expect(isDue(review, failedAt - 1, settings)).toBe(recall(review, failedAt - 1)! < settings.retention);
    const relearning = replay([...learnt, graded(failedAt, 'again')], settings).get(key)!;
    expect(relearning.fsrs!.state).toBe(State.Relearning);
    expect(isDue(relearning, failedAt + 9 * MINUTE, settings)).toBe(false);
    expect(isDue(relearning, failedAt + 10 * MINUTE, settings)).toBe(true);
  });

  test('a review card is due once its recall falls below the retention', () => {
    const learnt = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const review = replay(learnt, settings).get(key)!;
    const DAY = 24 * 60 * MINUTE;
    let day = 0;
    while (recall(review, t0 + day * DAY)! >= settings.retention) {
      expect(isDue(review, t0 + day * DAY, settings)).toBe(false);
      day += 1;
    }
    expect(day).toBeGreaterThan(0);
    expect(isDue(review, t0 + day * DAY, settings)).toBe(true);
  });

  test('higher retention gives a shorter review interval', () => {
    const log = [intro(t0), graded(t0, 'good'), graded(t0 + 10 * MINUTE, 'good')];
    const at90 = replay(log, { retention: 0.9 }).get(key)!.fsrs!;
    const at95 = replay(log, { retention: 0.95 }).get(key)!.fsrs!;
    expect(at90.state).toBe(State.Review);
    expect(at95.state).toBe(State.Review);
    expect(at95.due.getTime()).toBeLessThan(at90.due.getTime());
  });

  test('a graded entry marked assisted is ignored', () => {
    const assisted: LogEntry = { ...graded(t0 + MINUTE, 'good'), assisted: true };
    expect(replay([intro(t0), assisted], settings)).toEqual(replay([intro(t0)], settings));
  });

  test('a graded entry for a card never introduced starts the card at that entry', () => {
    const state = replay([graded(t0, 'good')], settings).get(key)!;
    expect(state.introducedAt).toBe(t0);
    expect(state.fsrs!.state).toBe(State.Learning);
  });
});
