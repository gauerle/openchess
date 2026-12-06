import { sideToMove, terminalEvaluation, type Evaluation, type OpeningData, type PositionKey, type Side } from '@opening-trainer/core';
import { now } from '../clock';
import { stockfish, type Engine } from './stockfish';

/*
 * Evaluations for grading (DIRECTIVES.md §5.1, §9): the bundle first, then the Lichess cloud
 * evaluation, then Stockfish in the browser. Every evaluation is in White's view, as core's
 * `Evaluation`. Nothing here throws: a step that fails gives `undefined` and the next one is tried.
 */

export const CLOUD_URL = 'https://lichess.org/api/cloud-eval';
/** After a 429, no cloud requests for a full minute (DIRECTIVES.md §11). */
export const CLOUD_PAUSE_MS = 60_000;
/** A cloud request that has not answered by then counts as failed (requests go one at a time). */
export const CLOUD_TIMEOUT_MS = 5_000;
export const ENGINE_DEPTH = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/**
 * The Lichess cloud evaluation's first line: `pvs[0].cp` or `pvs[0].mate`, with `depth`. The cloud
 * gives White's view already, so `mover` (the side to move) changes nothing. `undefined` for a
 * 404 body (`{ error }`) or any other shape.
 */
export function parseCloudEval(json: unknown, mover: Side): Evaluation | undefined {
  void mover;
  if (!isRecord(json) || !isInteger(json.depth) || !Array.isArray(json.pvs)) return undefined;
  const pv: unknown = json.pvs[0];
  if (!isRecord(pv)) return undefined;
  if (isInteger(pv.mate) && pv.mate !== 0) return { mate: pv.mate, depth: json.depth };
  if (isInteger(pv.cp)) return { cp: pv.cp, depth: json.depth };
  return undefined;
}

/**
 * A UCI `info` line's score, which is the side to move's (`mover`), in White's view: negated for
 * Black. `undefined` for a line with no score, a bound, a line after the first of a multi-line
 * search, or mate 0 (a finished game is evaluated by `terminalEvaluation`).
 */
export function parseUciInfo(line: string, mover: Side): Evaluation | undefined {
  if (!line.startsWith('info ')) return undefined;
  const depth = /\bdepth (\d+)/.exec(line);
  const score = /\bscore (cp|mate) (-?\d+)(?: (lowerbound|upperbound))?/.exec(line);
  const multipv = /\bmultipv (\d+)/.exec(line);
  if (!depth?.[1] || !score?.[2] || score[3] !== undefined) return undefined;
  if (multipv?.[1] !== undefined && multipv[1] !== '1') return undefined;
  const raw = Number(score[2]);
  const value = mover === 'white' || raw === 0 ? raw : -raw;
  if (score[1] === 'mate') return value === 0 ? undefined : { mate: value, depth: Number(depth[1]) };
  return { cp: value, depth: Number(depth[1]) };
}

export interface EvalDeps {
  /** The time now (ms): for the pause after a 429. */
  now: () => number;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** The last step; none, and that step gives `undefined`. */
  engine?: Engine;
}

export type Evaluate = (data: OpeningData, key: PositionKey) => Promise<Evaluation | undefined>;

/**
 * The evaluation chain: the bundle's evaluation; a finished game's own; the Lichess cloud (FEN =
 * key + " 0 1"; one request at a time; none for 60 s after a 429); Stockfish to depth 16. Results
 * from the cloud and Stockfish are kept in memory, and a position already being evaluated is not
 * asked again; a position that got nothing is asked again next time.
 */
export function createEvaluator(deps: EvalDeps): Evaluate {
  const kept = new Map<PositionKey, Evaluation>();
  const pending = new Map<PositionKey, Promise<Evaluation | undefined>>();
  let cloudQueue: Promise<unknown> = Promise.resolve();
  let pausedUntil = -Infinity;

  const cloudRequest = async (fen: string, mover: Side): Promise<Evaluation | undefined> => {
    if (deps.now() < pausedUntil) return undefined;
    try {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(CLOUD_TIMEOUT_MS) : undefined;
      const response = await deps.fetch(`${CLOUD_URL}?fen=${encodeURIComponent(fen)}`, signal ? { signal } : {});
      if (response.status === 429) {
        pausedUntil = deps.now() + CLOUD_PAUSE_MS;
        return undefined;
      }
      if (!response.ok) return undefined;
      return parseCloudEval(await response.json(), mover);
    } catch {
      return undefined;
    }
  };

  /** Queued behind every earlier cloud request. */
  const cloud = (fen: string, mover: Side): Promise<Evaluation | undefined> => {
    const result = cloudQueue.then(() => cloudRequest(fen, mover));
    cloudQueue = result;
    return result;
  };

  const engine = async (fen: string, mover: Side): Promise<Evaluation | undefined> => {
    try {
      const line = await deps.engine?.search(fen, ENGINE_DEPTH);
      return line === undefined ? undefined : parseUciInfo(line, mover);
    } catch {
      return undefined;
    }
  };

  const lookUp = async (key: PositionKey): Promise<Evaluation | undefined> => {
    const fen = `${key} 0 1`;
    const mover = sideToMove(key);
    const result = (await cloud(fen, mover)) ?? (await engine(fen, mover));
    if (result) kept.set(key, result);
    return result;
  };

  return async (data, key) => {
    const known = data.positions.get(key)?.evaluation ?? terminalEvaluation(key) ?? kept.get(key);
    if (known) return known;
    let request = pending.get(key);
    if (!request) {
      request = lookUp(key).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return request;
  };
}

let shared: Evaluate | undefined;

/** The app's evaluation chain (time from `clock.ts`, the browser's `fetch`, the Stockfish worker). */
export function evaluate(data: OpeningData, key: PositionKey): Promise<Evaluation | undefined> {
  shared ??= createEvaluator({ now, fetch: (url, init) => fetch(url, init), engine: stockfish() });
  return shared(data, key);
}
