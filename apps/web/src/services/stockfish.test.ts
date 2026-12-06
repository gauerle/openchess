import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEngine, SEARCH_TIMEOUT_MS, type EngineWorker } from './stockfish';

/** A worker that answers each `go` with the lines `reply` gives for the last `position`. */
class FakeWorker implements EngineWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly sent: string[] = [];
  terminated = false;
  private position = '';
  constructor(private readonly reply: (position: string) => string[] | undefined) {}

  postMessage(message: string): void {
    this.sent.push(message);
    if (message.startsWith('position ')) this.position = message;
    if (message.startsWith('go ')) {
      const lines = this.reply(this.position);
      if (lines) setTimeout(() => lines.forEach((line) => this.onmessage?.({ data: line } as MessageEvent)), 0);
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

const search = (cp: number) => [
  'info string NNUE evaluation using nn.nnue',
  'info depth 15 seldepth 20 multipv 1 score cp 10 nodes 5 pv e2e4',
  `info depth 16 seldepth 21 multipv 1 score cp ${cp} lowerbound nodes 6 pv e2e4`,
  `info depth 16 seldepth 22 multipv 1 score cp ${cp} nodes 7 pv e2e4`,
  'bestmove e2e4 ponder e7e5',
];

afterEach(() => {
  vi.useRealTimers();
});

describe('the Stockfish engine', () => {
  it('starts the worker once, sends the position and the depth, and gives the last exact score line', async () => {
    const workers: FakeWorker[] = [];
    const engine = createEngine(() => {
      const w = new FakeWorker(() => search(31));
      workers.push(w);
      return w;
    });
    expect(await engine.search('8/8/8/8/8/8/8/K6k w - - 0 1', 16)).toBe(
      'info depth 16 seldepth 22 multipv 1 score cp 31 nodes 7 pv e2e4',
    );
    await engine.search('8/8/8/8/8/8/8/K6k b - - 0 1', 16);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.sent).toEqual([
      'uci',
      'position fen 8/8/8/8/8/8/8/K6k w - - 0 1',
      'go depth 16',
      'position fen 8/8/8/8/8/8/8/K6k b - - 0 1',
      'go depth 16',
    ]);
  });

  it('runs one search at a time', async () => {
    const worker = new FakeWorker((position) => search(position.endsWith('w - - 0 1') ? 31 : -40));
    const engine = createEngine(() => worker);
    const [a, b] = await Promise.all([engine.search('k7/8/8/8/8/8/8/K7 w - - 0 1', 16), engine.search('k7/8/8/8/8/8/8/K7 b - - 0 1', 16)]);
    expect(a).toContain('score cp 31 nodes');
    expect(b).toContain('score cp -40 nodes');
    // The second position was sent only after the first search ended.
    expect(worker.sent.filter((m) => m.startsWith('go '))).toHaveLength(2);
    expect(worker.sent.indexOf('position fen k7/8/8/8/8/8/8/K7 b - - 0 1')).toBe(3);
  });

  it('gives nothing when the worker cannot be made', async () => {
    const engine = createEngine(() => {
      throw new Error('Worker is not defined');
    });
    expect(await engine.search('k7/8/8/8/8/8/8/K7 w - - 0 1', 16)).toBeUndefined();
  });

  it('gives nothing when the worker fails, and makes a new one for the next search', async () => {
    const workers: FakeWorker[] = [];
    const engine = createEngine(() => {
      const w = new FakeWorker(() => (workers.length === 1 ? undefined : search(5)));
      workers.push(w);
      return w;
    });
    const first = engine.search('k7/8/8/8/8/8/8/K7 w - - 0 1', 16);
    await vi.waitFor(() => expect(workers[0]?.onerror).not.toBeNull());
    workers[0]?.onerror?.({ message: 'failed to load the wasm' } as ErrorEvent);
    expect(await first).toBeUndefined();
    expect(workers[0]?.terminated).toBe(true);
    expect(await engine.search('k7/8/8/8/8/8/8/K7 w - - 0 1', 16)).toContain('score cp 5 nodes');
    expect(workers).toHaveLength(2);
  });

  it('gives nothing after the timeout and stops the worker', async () => {
    vi.useFakeTimers();
    const worker = new FakeWorker(() => undefined);
    const engine = createEngine(() => worker);
    const result = engine.search('k7/8/8/8/8/8/8/K7 w - - 0 1', 16);
    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS - 1);
    expect(worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBeUndefined();
    expect(worker.terminated).toBe(true);
  });
});
