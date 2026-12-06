import { keyAfterMoves, openingDataFromRows, type OpeningData, type PositionKey } from '@opening-trainer/core';
import { describe, expect, it, vi } from 'vitest';
import { CLOUD_PAUSE_MS, createEvaluator, parseCloudEval, parseUciInfo, type EvalDeps } from './evals';
import type { Engine } from './stockfish';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const START = key([]);
const AFTER_E4 = key(['e4']);
const AFTER_D4 = key(['d4']);
const MATED = key(['f3', 'e5', 'g4', 'Qh4']);
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

/** Only the start position has an evaluation in this bundle. */
const data: OpeningData = openingDataFromRows(
  [],
  [
    [START, 1000, 20, null, 30],
    [AFTER_E4, 600, null, null, null],
  ],
  [[START, 'e2e4', 'e4', AFTER_E4, 600, 300, 50, 250]],
);

const cloudBody = (cp: number) => JSON.stringify({ fen: 'x', knodes: 1, depth: 40, pvs: [{ moves: 'e7e5', cp }] });
const notFound = () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });

function deps(overrides: Partial<EvalDeps> = {}): EvalDeps & { fetch: ReturnType<typeof vi.fn> } {
  const fetch = vi.fn(async (_url: string) => new Response(cloudBody(31)));
  return { now: () => T0, fetch, ...overrides } as EvalDeps & { fetch: ReturnType<typeof vi.fn> };
}

function engine(line: string | undefined): Engine & { search: ReturnType<typeof vi.fn> } {
  return { search: vi.fn(async () => line) };
}

describe('parseCloudEval', () => {
  it('reads the first line of the cloud evaluation, already in White\'s view', () => {
    expect(parseCloudEval({ depth: 40, pvs: [{ cp: 31 }] }, 'black')).toEqual({ cp: 31, depth: 40 });
    expect(parseCloudEval({ depth: 40, pvs: [{ cp: 31 }] }, 'white')).toEqual({ cp: 31, depth: 40 });
    expect(parseCloudEval({ depth: 52, pvs: [{ mate: -2 }, { cp: -400 }] }, 'white')).toEqual({ mate: -2, depth: 52 });
  });

  it('is undefined for a 404 body or anything else', () => {
    expect(parseCloudEval({ error: 'Not found' }, 'white')).toBeUndefined();
    expect(parseCloudEval({ depth: 40, pvs: [] }, 'white')).toBeUndefined();
    expect(parseCloudEval({ pvs: [{ cp: 31 }] }, 'white')).toBeUndefined();
    expect(parseCloudEval({ depth: 40, pvs: [{ mate: 0 }] }, 'white')).toBeUndefined();
    expect(parseCloudEval(null, 'white')).toBeUndefined();
    expect(parseCloudEval('31', 'white')).toBeUndefined();
  });
});

describe('parseUciInfo', () => {
  it('turns the side to move\'s score into White\'s view', () => {
    expect(parseUciInfo('info depth 16 seldepth 20 score cp 31 nodes 1', 'black')).toEqual({ cp: -31, depth: 16 });
    expect(parseUciInfo('info depth 16 seldepth 20 score cp 31 nodes 1', 'white')).toEqual({ cp: 31, depth: 16 });
    expect(parseUciInfo('info depth 16 seldepth 9 multipv 1 score mate -3 nodes 1 pv e2e4', 'white')).toEqual({ mate: -3, depth: 16 });
    expect(parseUciInfo('info depth 16 seldepth 9 multipv 1 score mate -3 nodes 1 pv e2e4', 'black')).toEqual({ mate: 3, depth: 16 });
    expect(parseUciInfo('info depth 12 score cp 0 nodes 1', 'black')).toEqual({ cp: 0, depth: 12 });
  });

  it('is undefined for a bound, another line of a multi-line search, mate 0 or no score', () => {
    expect(parseUciInfo('info depth 16 score cp 31 lowerbound nodes 1', 'white')).toBeUndefined();
    expect(parseUciInfo('info depth 16 score cp 31 upperbound nodes 1', 'white')).toBeUndefined();
    expect(parseUciInfo('info depth 16 multipv 2 score cp 31 nodes 1', 'white')).toBeUndefined();
    expect(parseUciInfo('info depth 0 score mate 0', 'white')).toBeUndefined();
    expect(parseUciInfo('info string NNUE evaluation using nn.nnue', 'white')).toBeUndefined();
    expect(parseUciInfo('bestmove e2e4 ponder e7e5', 'white')).toBeUndefined();
  });
});

describe('evaluate', () => {
  it('takes the bundle\'s evaluation first, with no request', async () => {
    const d = deps();
    const sf = engine('info depth 16 score cp 99');
    expect(await createEvaluator({ ...d, engine: sf })(data, START)).toEqual({ cp: 20, depth: 30 });
    expect(d.fetch).not.toHaveBeenCalled();
    expect(sf.search).not.toHaveBeenCalled();
  });

  it('gives a finished game its own evaluation, with no request', async () => {
    const d = deps();
    expect(await createEvaluator(d)(data, MATED)).toEqual({ mate: -1, depth: 0 });
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('asks the Lichess cloud next, with the key as a FEN', async () => {
    const d = deps();
    expect(await createEvaluator(d)(data, AFTER_E4)).toEqual({ cp: 31, depth: 40 });
    expect(d.fetch).toHaveBeenCalledTimes(1);
    const url = new URL(String(d.fetch.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe('https://lichess.org/api/cloud-eval');
    expect(url.searchParams.get('fen')).toBe(`${AFTER_E4} 0 1`);
  });

  it('runs Stockfish to depth 16 when the cloud has nothing', async () => {
    const sf = engine('info depth 16 seldepth 22 multipv 1 score cp 25 nodes 9 pv e7e5');
    const evaluate = createEvaluator({ ...deps({ fetch: vi.fn(async () => notFound()) }), engine: sf });
    // Black to move after 1.e4: +0.25 for Black is −0.25 in White's view.
    expect(await evaluate(data, AFTER_E4)).toEqual({ cp: -25, depth: 16 });
    expect(sf.search).toHaveBeenCalledWith(`${AFTER_E4} 0 1`, 16);
  });

  it('is undefined when the cloud request fails and there is no engine', async () => {
    const evaluate = createEvaluator(deps({ fetch: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) }));
    expect(await evaluate(data, AFTER_E4)).toBeUndefined();
  });

  it('is undefined when the cloud request fails and the engine gives nothing or throws', async () => {
    const offline = { fetch: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) };
    expect(await createEvaluator({ ...deps(offline), engine: engine(undefined) })(data, AFTER_E4)).toBeUndefined();
    const broken: Engine = { search: () => Promise.reject(new Error('no worker')) };
    expect(await createEvaluator({ ...deps(offline), engine: broken })(data, AFTER_E4)).toBeUndefined();
  });

  it('keeps a result: the same position again makes no second request', async () => {
    const d = deps();
    const evaluate = createEvaluator(d);
    const first = await evaluate(data, AFTER_E4);
    expect(await evaluate(data, AFTER_E4)).toEqual(first);
    expect(d.fetch).toHaveBeenCalledTimes(1);
  });

  it('asks again later for a position that got no evaluation', async () => {
    let up = false;
    const fetch = vi.fn(async () => (up ? new Response(cloudBody(31)) : Promise.reject(new TypeError('offline'))));
    const evaluate = createEvaluator(deps({ fetch }));
    expect(await evaluate(data, AFTER_E4)).toBeUndefined();
    up = true;
    expect(await evaluate(data, AFTER_E4)).toEqual({ cp: 31, depth: 40 });
  });

  it('sends one cloud request at a time', async () => {
    const answers: (() => void)[] = [];
    const fetch = vi.fn(
      () => new Promise<Response>((resolve) => answers.push(() => resolve(new Response(cloudBody(31))))),
    );
    const evaluate = createEvaluator(deps({ fetch }));
    const first = evaluate(data, AFTER_E4);
    const second = evaluate(data, AFTER_D4);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetch).toHaveBeenCalledTimes(1);
    answers[0]?.();
    await first;
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    answers[1]?.();
    expect(await second).toEqual({ cp: 31, depth: 40 });
  });

  it('asks the same position once while its request is on the way', async () => {
    const d = deps();
    const evaluate = createEvaluator(d);
    const [a, b] = await Promise.all([evaluate(data, AFTER_E4), evaluate(data, AFTER_E4)]);
    expect(a).toEqual(b);
    expect(d.fetch).toHaveBeenCalledTimes(1);
  });

  it('sends no cloud request for 60 s after a 429, and uses Stockfish meanwhile', async () => {
    let t = T0;
    const fetch = vi.fn(async () => new Response('', { status: 429 }));
    const sf = engine(undefined);
    const evaluate = createEvaluator({ now: () => t, fetch, engine: sf });
    expect(await evaluate(data, AFTER_E4)).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sf.search).toHaveBeenCalledTimes(1);

    t = T0 + CLOUD_PAUSE_MS - 1;
    expect(await evaluate(data, AFTER_D4)).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sf.search).toHaveBeenCalledTimes(2);

    t = T0 + CLOUD_PAUSE_MS;
    fetch.mockImplementation(async () => new Response(cloudBody(-12)));
    expect(await evaluate(data, AFTER_D4)).toEqual({ cp: -12, depth: 40 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
