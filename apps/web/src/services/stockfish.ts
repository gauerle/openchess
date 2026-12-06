/*
 * Stockfish in a Web Worker (DIRECTIVES.md §8, §10): the lite single-threaded build of the
 * `stockfish` package, copied into `public/stockfish/` by `scripts/copy-stockfish.mjs`. It is the
 * last step of the evaluation chain (`evals.ts`) and is started on first use.
 */

/** The engine file under the app's base; the `.wasm` beside it is found by the engine itself. */
export const ENGINE_FILE = 'stockfish/stockfish-19-lite-single.js';

/** A search (including the engine's start on first use) that has not ended by then gives nothing. */
export const SEARCH_TIMEOUT_MS = 15_000;

/**
 * The drill waits at most this long for the evaluations that judge a move (all keys together,
 * whatever the source); an evaluation that has not arrived by then counts as missing.
 */
export const CHECK_TIMEOUT_MS = 10_000;

/** What the engine needs of a `Worker`. */
export interface EngineWorker {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: string): void;
  terminate(): void;
}

export interface Engine {
  /**
   * Searches `fen` to `depth` and gives the last exact score line it printed (an `info … score …`
   * line that is not a bound or a second line of a multi-line search); `undefined` when the worker
   * can't be made, fails, or the search does not end within the timeout. Never rejects.
   */
  search(fen: string, depth: number): Promise<string | undefined>;
}

/** A score line to keep: not a bound and not a line other than the first of a multi-line search. */
function exactScore(line: string): boolean {
  return line.startsWith('info ') && / score (cp|mate) /.test(line) && !/bound\b/.test(line) && !/ multipv (?!1\b)\d+/.test(line);
}

/**
 * An engine over workers made by `makeWorker`, one search at a time. A worker that fails or
 * times out is terminated; the next search makes a new one.
 */
export function createEngine(makeWorker: () => EngineWorker, timeoutMs = SEARCH_TIMEOUT_MS): Engine {
  let worker: EngineWorker | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const run = (fen: string, depth: number) =>
    new Promise<string | undefined>((resolve) => {
      if (!worker) {
        try {
          worker = makeWorker();
          worker.postMessage('uci');
        } catch {
          worker = undefined;
          resolve(undefined);
          return;
        }
      }
      const w = worker;
      let last: string | undefined;
      const finish = (line: string | undefined, failed: boolean) => {
        clearTimeout(timer);
        w.onmessage = null;
        w.onerror = null;
        if (failed) {
          w.terminate();
          if (worker === w) worker = undefined;
        }
        resolve(line);
      };
      const timer = setTimeout(() => finish(undefined, true), timeoutMs);
      w.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        if (exactScore(event.data)) last = event.data;
        else if (event.data.startsWith('bestmove')) finish(last, false);
      };
      w.onerror = () => finish(undefined, true);
      try {
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth}`);
      } catch {
        finish(undefined, true);
      }
    });

  return {
    search(fen, depth) {
      const result = queue.then(() => run(fen, depth));
      queue = result;
      return result;
    },
  };
}

let shared: Engine | undefined;

/** The app's engine, on the engine file copied under the app's base (a classic worker script). */
export function stockfish(): Engine {
  shared ??= createEngine(() => new Worker(`${import.meta.env.BASE_URL}${ENGINE_FILE}`));
  return shared;
}
