import { keyAfterMoves, openingDataFromRows, type PositionKey } from '@opening-trainer/core';
import { describe, expect, it, vi } from 'vitest';
import type { EvaluationRequest, Write } from './drill';
import { EvaluationChecks, type ChecksDeps } from './evaluation-checks';
import type { SourcedEvaluation } from './services/evals';
import { CHECK_TIMEOUT_MS } from './services/stockfish';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const A = key(['e4']);
const B = key(['d4']);
const data = openingDataFromRows([], [], []);
const cloud = (cp: number): SourcedEvaluation => ({ evaluation: { cp, depth: 40 }, source: 'cloud' });

/** A session with one pending request, recording what it is handed. */
function fakeSession(request: EvaluationRequest | undefined) {
  return {
    evaluationRequest: request,
    evaluated: vi.fn((_id: number, _results: ReadonlyMap<PositionKey, SourcedEvaluation | undefined>, _now: number): Write[] => []),
  };
}

/** Evaluations answered by hand, and a time limit fired by hand. */
function controls() {
  const answers = new Map<PositionKey, (e: SourcedEvaluation | undefined) => void>();
  const evaluate = vi.fn(
    (_data: unknown, k: PositionKey) => new Promise<SourcedEvaluation | undefined>((resolve) => answers.set(k, resolve)),
  );
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const deps: ChecksDeps = {
    evaluator: { evaluate },
    now: () => 1234,
    after: (fn, ms) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  };
  return { answers, evaluate, timers, deps };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('EvaluationChecks', () => {
  it('evaluates each key once per request and hands back every result when all have arrived', async () => {
    const session = fakeSession({ id: 1, keys: [A, B] });
    const { answers, evaluate, timers, deps } = controls();
    const deliver = vi.fn((call: () => Write[]) => call());
    const checks = new EvaluationChecks(session, data, deps, deliver, vi.fn());
    checks.start();
    checks.start();
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(timers.map((t) => t.ms)).toEqual([CHECK_TIMEOUT_MS]);
    answers.get(A)?.(cloud(10));
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    answers.get(B)?.(undefined);
    await flush();
    expect(session.evaluated).toHaveBeenCalledTimes(1);
    expect(session.evaluated).toHaveBeenCalledWith(1, new Map([[A, cloud(10)], [B, undefined]]), 1234);
    expect(timers[0]?.cancelled).toBe(true);
  });

  it('starts a new request when the id changes', () => {
    const session = fakeSession({ id: 1, keys: [A] });
    const { evaluate, deps } = controls();
    const checks = new EvaluationChecks(session, data, deps, (call) => call(), vi.fn());
    checks.start();
    session.evaluationRequest = { id: 2, keys: [B] };
    checks.start();
    session.evaluationRequest = undefined;
    checks.start();
    expect(evaluate.mock.calls.map(([, k]) => k)).toEqual([A, B]);
  });

  it('hands back what has arrived when the time limit runs out, and nothing after it', async () => {
    const session = fakeSession({ id: 3, keys: [A, B] });
    const { answers, timers, deps } = controls();
    const checks = new EvaluationChecks(session, data, deps, (call) => call(), vi.fn());
    checks.start();
    answers.get(A)?.(cloud(10));
    await flush();
    timers[0]?.fn();
    expect(session.evaluated).toHaveBeenCalledWith(3, new Map([[A, cloud(10)]]), 1234);
    answers.get(B)?.(cloud(20));
    await flush();
    expect(session.evaluated).toHaveBeenCalledTimes(1);
  });

  it('runs out after CHECK_TIMEOUT_MS with the default timer', async () => {
    vi.useFakeTimers();
    try {
      const session = fakeSession({ id: 4, keys: [A] });
      const deps: ChecksDeps = { evaluator: { evaluate: () => new Promise(() => {}) }, now: () => 99 };
      new EvaluationChecks(session, data, deps, (call) => call(), vi.fn()).start();
      await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1);
      expect(session.evaluated).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(session.evaluated).toHaveBeenCalledWith(4, new Map(), 99);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a result that arrives after the screen left', async () => {
    const session = fakeSession({ id: 5, keys: [A] });
    const { answers, timers, deps } = controls();
    const deliver = vi.fn((call: () => Write[]) => call());
    const checks = new EvaluationChecks(session, data, deps, deliver, vi.fn());
    checks.start();
    checks.unmount();
    answers.get(A)?.(cloud(10));
    await flush();
    timers[0]?.fn();
    expect(deliver).not.toHaveBeenCalled();
    expect(session.evaluated).not.toHaveBeenCalled();
  });

  it('takes an evaluation that rejects as missing', async () => {
    const session = fakeSession({ id: 6, keys: [A] });
    const deps: ChecksDeps = { evaluator: { evaluate: () => Promise.reject(new Error('boom')) }, now: () => 1 };
    new EvaluationChecks(session, data, deps, (call) => call(), vi.fn()).start();
    await flush();
    expect(session.evaluated).toHaveBeenCalledWith(6, new Map([[A, undefined]]), 1);
  });

  it('sends a throw while handing back to onError, not to an unhandled rejection', async () => {
    const session = fakeSession({ id: 7, keys: [A] });
    session.evaluated.mockImplementation(() => {
      throw new RangeError('bad state');
    });
    const { answers, deps } = controls();
    const onError = vi.fn();
    const checks = new EvaluationChecks(session, data, deps, (call) => call(), onError);
    checks.start();
    answers.get(A)?.(cloud(10));
    await flush();
    expect(onError).toHaveBeenCalledWith(new RangeError('bad state'));
  });
});
