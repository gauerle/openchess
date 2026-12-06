import type { OpeningData, PositionKey } from '@opening-trainer/core';
import type { DrillSession, Write } from './drill';
import type { Evaluator, SourcedEvaluation } from './services/evals';
import { CHECK_TIMEOUT_MS } from './services/stockfish';

export interface ChecksDeps {
  evaluator: Pick<Evaluator, 'evaluate'>;
  /** The time now (ms), from `clock.ts` in the app. */
  now: () => number;
  /** Runs `fn` after `ms` and returns a cancel; `setTimeout` by default. */
  after?: (fn: () => void, ms: number) => () => void;
  /** The overall time limit on one move's evaluations; `CHECK_TIMEOUT_MS` by default. */
  timeoutMs?: number;
}

const afterTimeout = (fn: () => void, ms: number): (() => void) => {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
};

/**
 * Runs the evaluations a drill move waits for (`DrillSession.evaluationRequest`), once per
 * request id, and hands what arrived to the session (`evaluated`) through `deliver`: when every
 * key has answered, or when the time limit runs out, with whatever has arrived (a missing one
 * makes the move not sound). While unmounted (the screen left) results are dropped. A throw while
 * delivering goes to `onError`, never to an unhandled rejection.
 */
export class EvaluationChecks {
  private asked = 0;
  private mounted = true;

  constructor(
    private readonly session: Pick<DrillSession, 'evaluationRequest' | 'evaluated'>,
    private readonly data: OpeningData,
    private readonly deps: ChecksDeps,
    private readonly deliver: (call: () => Write[]) => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  /** The screen is shown (again): results are delivered. */
  mount(): void {
    this.mounted = true;
  }

  /** The screen left: results that come later are dropped. */
  unmount(): void {
    this.mounted = false;
  }

  /** Starts the session's pending request, if there is one that has not been started. */
  start(): void {
    const request = this.session.evaluationRequest;
    if (!request || request.id === this.asked) return;
    this.asked = request.id;
    const results = new Map<PositionKey, SourcedEvaluation | undefined>();
    let done = false;
    let cancel = () => {};
    const finish = () => {
      if (done) return;
      done = true;
      cancel();
      if (!this.mounted) return;
      try {
        this.deliver(() => this.session.evaluated(request.id, new Map(results), this.deps.now()));
      } catch (error) {
        this.onError(error);
      }
    };
    cancel = (this.deps.after ?? afterTimeout)(finish, this.deps.timeoutMs ?? CHECK_TIMEOUT_MS);
    for (const key of request.keys) {
      void this.deps.evaluator
        .evaluate(this.data, key)
        .then(
          (e) => results.set(key, e),
          () => results.set(key, undefined),
        )
        .then(() => {
          if (results.size === request.keys.length) finish();
        });
    }
  }
}
