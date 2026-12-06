import 'fake-indexeddb/auto';
import { keyAfterMoves, openingDataFromRows, type OpeningData, type PositionKey } from '@opening-trainer/core';
import { describe, expect, it, vi } from 'vitest';
import type { Explanation } from '../data/db';
import {
  createWikibooks,
  EXCERPT_CHARS,
  excerptFrom,
  ExplanationLoader,
  explainPosition,
  MAX_AGE_MS,
  missExplanations,
  pageText,
  PARSER_VERSION,
  REQUEST_TIMEOUT_MS,
  SHORT_EXCERPT_CHARS,
  historyUrl,
  pageFor,
  pageUrl,
  parseIndex,
  WIKIBOOKS_API,
  type ExplanationStore,
  type IndexPage,
  type WikibooksDeps,
  type WikibooksIndex,
} from './wikibooks';

/*
 * Neutral fixtures only: headings and placeholder sentences, never Wikibooks text and never
 * anything written about chess (DIRECTIVES.md D5). Titles follow the Wikibooks pattern.
 */

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const K0 = key([]);
const K1 = key(['e4']);
const K2 = key(['e4', 'c5']);
const K3 = key(['e4', 'c5', 'Nf3']);
const K4 = key(['e4', 'c5', 'Nf3', 'd6']);
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

const page = (title: string, k: PositionKey, length: number): IndexPage => ({ title, key: k, length });
const P1 = page('Chess Opening Theory/1. e4', K1, 5000);
const P2 = page('Chess Opening Theory/1. e4/1...c5', K2, 4000);
const P3 = page('Chess Opening Theory/1. e4/1...c5/2. Nf3', K3, 120);

const index: WikibooksIndex = {
  source: 'https://en.wikibooks.org/wiki/Chess_Opening_Theory',
  built: '2026-12-06',
  pages: [P1, P2, P3],
};

/** No lead: the first section is empty (only a sub-heading under it), the second has text. */
const EXTRACT = [
  '',
  '== Heading one ==',
  '',
  '=== Heading two ===',
  'Sentence one. Sentence two.',
  '',
  '',
  'Sentence three.',
  '',
  '== Heading three ==',
  'Sentence four.',
].join('\n');

const EXCERPT = 'Sentence one. Sentence two.\n\nSentence three.';

describe('pageText', () => {
  it('takes the lead when the page has one', () => {
    expect(pageText('Lead one. Lead two.\n\n== Heading ==\nSentence one.')).toBe('Lead one. Lead two.');
  });

  it('takes the lead of a page with no heading', () => {
    expect(pageText('\nSentence one.\n\nSentence two.\n')).toBe('Sentence one.\n\nSentence two.');
  });

  it('with no lead, takes the first section with text, whatever its level', () => {
    expect(pageText(EXTRACT)).toBe(EXCERPT);
  });

  it('skips tables, statistics and lists of links', () => {
    const skipped = ['Theory table', 'Statistics', 'References', 'See also', 'External links', 'Further reading'];
    const text = [...skipped.flatMap((h) => [`== ${h} ==`, 'Not this.']), '== Heading ==', 'Sentence one.'].join('\n');
    expect(pageText(text)).toBe('Sentence one.');
    expect(pageText(skipped.flatMap((h) => [`== ${h} ==`, 'Not this.']).join('\n'))).toBe('');
  });

  it('is empty for a page that is only a heading and a sub-heading', () => {
    expect(pageText('== Heading one ==\n\n=== Heading two ===\n')).toBe('');
    expect(excerptFrom('== Heading one ==\n\n=== Heading two ===\n')).toBe('');
  });
});

describe('excerptFrom', () => {
  it('keeps a short text whole', () => {
    expect(excerptFrom(EXTRACT)).toBe(EXCERPT);
  });

  it('stops at about 300 characters, at a sentence end', () => {
    const sentence = 'Word '.repeat(19) + 'end.';
    const text = `== Heading ==\n${Array.from({ length: 5 }, () => sentence).join(' ')}`;
    const excerpt = excerptFrom(text);
    expect(excerpt).toBe(Array.from({ length: 3 }, () => sentence).join(' '));
    expect(excerpt.length).toBeLessThanOrEqual(EXCERPT_CHARS);
    expect(excerptFrom(text, SHORT_EXCERPT_CHARS)).toBe(sentence);
  });

  it('cuts at the last sentence end that fits', () => {
    expect(excerptFrom(EXTRACT, 30)).toBe('Sentence one. Sentence two.');
    expect(excerptFrom(EXTRACT, 20)).toBe('Sentence one.');
  });

  it('cuts mid-sentence, at a word with an ellipsis, only when the first sentence is longer', () => {
    expect(excerptFrom('== Heading ==\nWordone wordtwo wordthree wordfour.', 20)).toBe('Wordone wordtwo…');
  });

  describe('is not fooled by marks that do not end a sentence', () => {
    const cases: [string, string][] = [
      ['a numbered item', 'Step 1. Then one more. And a last one.'],
      ['a move number with dots', 'Then 3... Nf6 comes. And a last one.'],
      ['an ellipsis', 'Then... and so on. And a last one.'],
      ['!?', 'Then x!? comes here. And a last one.'],
      ['?!', 'Then x?! comes here. And a last one.'],
      ['!!', 'Then x!! comes here. And a last one.'],
      ['??', 'Then x?? comes here. And a last one.'],
      ['e.g.', 'Then e.g. this one. And a last one.'],
      ['i.e.', 'Then i.e. this one. And a last one.'],
    ];
    for (const [name, text] of cases) {
      it(name, () => {
        const first = text.slice(0, text.indexOf('. And') + 1);
        expect(excerptFrom(`== Heading ==\n${text}`, first.length + 5)).toBe(first);
      });
    }
  });
});

describe('pageFor', () => {
  it('is the page of the last position on the path, exact', () => {
    expect(pageFor(index, [K0, K1, K2])).toEqual({ page: P2, exact: true });
  });

  it('skips a stub and takes the nearest earlier position with a page', () => {
    expect(pageFor(index, [K0, K1, K2, K3])).toEqual({ page: P2, exact: false });
    expect(pageFor(index, [K0, K1, K2, K3, K4])).toEqual({ page: P2, exact: false });
  });

  it('is undefined when no position on the path has a page', () => {
    expect(pageFor(index, [K0])).toBeUndefined();
    expect(pageFor(index, [])).toBeUndefined();
  });

  it('takes the longest page when two titles reach the same position', () => {
    const other = page('Chess Opening Theory/1. e4/1...c5/x', K2, 9000);
    expect(pageFor({ ...index, pages: [P1, P2, other] }, [K0, K1, K2])).toEqual({ page: other, exact: true });
  });
});

describe('links', () => {
  it('builds the page link and the history link from the title', () => {
    expect(pageUrl('Chess Opening Theory/1. e4/1...c5')).toBe('https://en.wikibooks.org/wiki/Chess_Opening_Theory/1._e4/1...c5');
    expect(historyUrl('Chess Opening Theory/1. e4/1...c5')).toBe(
      'https://en.wikibooks.org/w/index.php?title=Chess_Opening_Theory%2F1._e4%2F1...c5&action=history',
    );
  });
});

describe('parseIndex', () => {
  it('reads the index file and rejects anything else', () => {
    expect(parseIndex(JSON.parse(JSON.stringify(index)))).toEqual(index);
    expect(parseIndex({ source: 'x', built: 'y', pages: [{ title: 1 }] })).toBeUndefined();
    expect(parseIndex(null)).toBeUndefined();
  });
});

describe('explainPosition', () => {
  const data: OpeningData = openingDataFromRows(
    [],
    [
      [K2, 1000, null, null, null],
      [K3, 800, null, null, null],
    ],
    [
      [K2, 'g1f3', 'Nf3', K3, 800, 400, 100, 300],
      [K3, 'd7d6', 'd6', K4, 600, 300, 100, 200],
    ],
  );

  it('is the page when the position has one', () => {
    expect(explainPosition(index, data, [K0, K1, K2])).toEqual({
      kind: 'page',
      page: P2,
      gameData: 'Next move at your level: 2.Nf3 in 100% of 800 games (from game data)',
    });
  });

  it('names the nearest page and gives the game-data line when the position has none', () => {
    expect(explainPosition(index, data, [K0, K1, K2, K3])).toEqual({
      kind: 'none',
      nearest: P2,
      gameData: 'Next move at your level: 2…d6 in 100% of 600 games (from game data)',
    });
    expect(explainPosition(index, data, [K0])).toEqual({ kind: 'none' });
  });

  it('states no share from fewer than 50 games (DIRECTIVES 1.16 §4.4)', () => {
    const few = openingDataFromRows([], [[K3, 49, null, null, null]], [[K3, 'd7d6', 'd6', K4, 49, 20, 9, 20]]);
    expect(explainPosition(index, few, [K0, K1, K2, K3])).toMatchObject({
      gameData: 'Next move at your level: 2…d6, few games (49) (from game data)',
    });
  });

  it('is unavailable, with the game-data line, when the index could not be loaded', () => {
    expect(explainPosition(undefined, data, [K0, K1, K2])).toEqual({
      kind: 'unavailable',
      gameData: 'Next move at your level: 2.Nf3 in 100% of 800 games (from game data)',
    });
  });
});

describe('missExplanations', () => {
  const data = openingDataFromRows([], [], []);
  const K2b = key(['e4', 'e5']);
  const P2b = page('Chess Opening Theory/1. e4/1...e5', K2b, 3000);

  it('gives your move, then the move you played', () => {
    expect(missExplanations({ ...index, pages: [P1, P2, P2b] }, data, [K0, K1, K2], [K0, K1, K2b])).toEqual({
      yours: { kind: 'page', page: P2 },
      played: { kind: 'page', page: P2b },
    });
  });

  it('gives the nearest page for the move you played when it has none of its own', () => {
    // Your move's page is P2; the move you played has no page, its nearest is P1.
    const elsewhere = key(['e4', 'e6']);
    expect(missExplanations(index, data, [K0, K1, K2], [K0, K1, elsewhere])).toEqual({
      yours: { kind: 'page', page: P2 },
      played: { kind: 'none', nearest: P1 },
    });
  });

  it('leaves out the move you played when it would show the same page', () => {
    // Neither move has a page: both nearest pages are P1.
    expect(missExplanations(index, data, [K0, K1, key(['e4', 'd5'])], [K0, K1, key(['e4', 'e6'])])).toEqual({
      yours: { kind: 'none', nearest: P1 },
    });
    expect(missExplanations(undefined, data, [K0, K1, K2], [K0, K1, K2b])).toEqual({ yours: { kind: 'unavailable' } });
  });
});

interface Fake {
  deps: WikibooksDeps;
  fetch: ReturnType<typeof vi.fn>;
  stored: Map<string, Explanation>;
}

const body = (title: string, extract = EXTRACT, lastrevid = 42) =>
  JSON.stringify({ batchcomplete: true, query: { pages: [{ pageid: 1, ns: 0, title, lastrevid, extract }] } });

function fake(respond: (url: string) => Promise<Response> = async (url) => new Response(body(titleOf(url)))): Fake {
  const stored = new Map<string, Explanation>();
  const store: ExplanationStore = {
    get: async (title) => stored.get(title),
    put: async (e) => {
      stored.set(e.title, e);
    },
  };
  const fetch = vi.fn((url: string, _init?: RequestInit) => respond(url));
  return { deps: { fetch, store, now: () => clock.now }, fetch, stored };
}

/** The fakes' clock: `T0` unless a test moves it. */
const clock = { now: T0 };

function titleOf(url: string): string {
  return new URL(url).searchParams.get('titles') ?? '';
}

describe('explanationFor', () => {
  it('fetches the excerpt with origin=* and the Api-User-Agent header, and keeps it by title', async () => {
    const f = fake();
    const wikibooks = createWikibooks(f.deps);
    const expected: Explanation = {
      title: P2.title,
      url: pageUrl(P2.title),
      historyUrl: historyUrl(P2.title),
      excerpt: EXCERPT,
      lastrevid: 42,
      fetched: T0,
      parser: PARSER_VERSION,
    };
    expect(await wikibooks.explanationFor(index, [K0, K1, K2])).toEqual(expected);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = f.fetch.mock.calls[0]! as [string, RequestInit];
    expect(url.startsWith(`${WIKIBOOKS_API}?`)).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get('origin')).toBe('*');
    expect(params.get('prop')).toBe('extracts|info');
    expect(params.get('explaintext')).toBe('1');
    expect(params.get('titles')).toBe(P2.title);
    expect(new Headers(init.headers).get('Api-User-Agent')).toBe(
      'OpeningTrainer/0.1 (open-source chess opening trainer; https://github.com/gauerle/openchess)',
    );
    expect(f.stored.get(P2.title)).toEqual(expected);
  });

  it('makes no second request for a page it already keeps', async () => {
    const f = fake();
    const wikibooks = createWikibooks(f.deps);
    await wikibooks.explanationFor(index, [K0, K1, K2]);
    // The nearest page of a stub's position is the same page.
    const again = await wikibooks.explanationFor(index, [K0, K1, K2, K3]);
    expect(again?.title).toBe(P2.title);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    // A new session (same store) reads it from the store.
    const later = createWikibooks(f.deps);
    expect((await later.explanationFor(index, [K0, K1, K2]))?.excerpt).toBe(again?.excerpt);
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('sends one request at a time', async () => {
    const pending: (() => void)[] = [];
    const f = fake(
      (url) =>
        new Promise<Response>((resolve) => {
          pending.push(() => resolve(new Response(body(titleOf(url)))));
        }),
    );
    const wikibooks = createWikibooks(f.deps);
    const first = wikibooks.explanationFor(index, [K0, K1]);
    const second = wikibooks.explanationFor(index, [K0, K1, K2]);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(1));
    // The second request waits for the first to finish.
    await new Promise((r) => setTimeout(r, 10));
    expect(f.fetch).toHaveBeenCalledTimes(1);
    pending.shift()?.();
    expect((await first)?.title).toBe(P1.title);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(2));
    pending.shift()?.();
    expect((await second)?.title).toBe(P2.title);
  });

  it('gives undefined, keeps nothing and asks again next time when the request fails', async () => {
    const offline = fake(async () => {
      throw new TypeError('Failed to fetch');
    });
    const wikibooks = createWikibooks(offline.deps);
    await expect(wikibooks.explanationFor(index, [K0, K1, K2])).resolves.toBeUndefined();
    expect(offline.stored.size).toBe(0);
    await wikibooks.explanationFor(index, [K0, K1, K2]);
    expect(offline.fetch).toHaveBeenCalledTimes(2);

    for (const response of [
      new Response('busy', { status: 503 }),
      new Response('not json'),
      new Response(JSON.stringify({ query: { pages: [{ title: P2.title, missing: true }] } })),
    ]) {
      const f = fake(async () => response);
      await expect(createWikibooks(f.deps).explanationFor(index, [K0, K1, K2])).resolves.toBeUndefined();
      expect(f.stored.size).toBe(0);
    }
  });

  it('aborts a request that has not answered in 10 s', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const f = fake();
      f.fetch.mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_, reject) => {
            signal = init?.signal ?? undefined;
            signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }),
      );
      const result = createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]);
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal?.aborted).toBe(true);
      await expect(result).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fetches a kept page again after 30 days, and keeps the old text when that fails', async () => {
    const f = fake();
    await createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]);
    try {
      clock.now = T0 + MAX_AGE_MS;
      await createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]);
      expect(f.fetch).toHaveBeenCalledTimes(1);
      clock.now = T0 + MAX_AGE_MS + 1;
      f.fetch.mockImplementationOnce(async () => {
        throw new TypeError('Failed to fetch');
      });
      expect((await createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]))?.fetched).toBe(T0);
      expect(f.fetch).toHaveBeenCalledTimes(2);
      const renewed = await createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]);
      expect(renewed?.fetched).toBe(T0 + MAX_AGE_MS + 1);
      expect(f.stored.get(P2.title)?.fetched).toBe(T0 + MAX_AGE_MS + 1);
    } finally {
      clock.now = T0;
    }
  });

  it('treats a record from another parser version, or one with no text, as missing', async () => {
    for (const old of [{ parser: undefined }, { parser: PARSER_VERSION - 1 }, { excerpt: '' }]) {
      const f = fake();
      f.stored.set(P2.title, { title: P2.title, url: '', historyUrl: '', excerpt: 'Old.', lastrevid: 1, fetched: T0, parser: PARSER_VERSION, ...old });
      expect((await createWikibooks(f.deps).explanationFor(index, [K0, K1, K2]))?.excerpt).toBe(EXCERPT);
      expect(f.fetch).toHaveBeenCalledTimes(1);
      expect(f.stored.get(P2.title)?.parser).toBe(PARSER_VERSION);
    }
  });

  it('never stores a page with no text to quote, and does not ask again this session', async () => {
    const f = fake(async (url) => new Response(body(titleOf(url), '== Heading one ==\n\n=== Heading two ===\n')));
    const wikibooks = createWikibooks(f.deps);
    expect((await wikibooks.explanationFor(index, [K0, K1, K2]))?.excerpt).toBe('');
    expect(f.stored.size).toBe(0);
    expect((await wikibooks.explanationFor(index, [K0, K1, K2]))?.excerpt).toBe('');
    expect(f.fetch).toHaveBeenCalledTimes(1);
  });

  it('drops a queued request nobody wants any more, but not one in flight', async () => {
    const pending: (() => void)[] = [];
    const f = fake(
      (url) =>
        new Promise<Response>((resolve) => {
          pending.push(() => resolve(new Response(body(titleOf(url)))));
        }),
    );
    const wikibooks = createWikibooks(f.deps);
    const inFlight = new AbortController();
    const queued = new AbortController();
    const first = wikibooks.explanationFor(index, [K0, K1], inFlight.signal);
    const second = wikibooks.explanationFor(index, [K0, K1, K2], queued.signal);
    const third = wikibooks.explanationFor(index, [K0, K1, K2, K4]);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(1));
    inFlight.abort();
    queued.abort();
    const [, init] = f.fetch.mock.calls[0]! as [string, RequestInit];
    expect(init.signal?.aborted).toBe(false);
    pending.shift()?.();
    expect((await first)?.title).toBe(P1.title);
    // The second (P2) is still wanted by the third (same page): it is fetched once.
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(2));
    pending.shift()?.();
    expect((await third)?.title).toBe(P2.title);
    await second;

    // Wanted by nobody by its turn: never requested.
    const dropped = new AbortController();
    const blocking = wikibooks.explanation('Chess Opening Theory/blocking');
    const gone = wikibooks.explanation('Chess Opening Theory/gone', dropped.signal);
    await vi.waitFor(() => expect(f.fetch).toHaveBeenCalledTimes(3));
    dropped.abort();
    pending.shift()?.();
    await blocking;
    await expect(gone).resolves.toBeUndefined();
    await new Promise((r) => setTimeout(r, 10));
    expect(f.fetch.mock.calls.map(([url]) => titleOf(url as string))).toEqual([P1.title, P2.title, 'Chess Opening Theory/blocking']);
  });

  it('still answers when the store fails', async () => {
    const f = fake();
    const broken: ExplanationStore = {
      get: async () => {
        throw new Error('store closed');
      },
      put: async () => {
        throw new Error('store closed');
      },
    };
    const wikibooks = createWikibooks({ ...f.deps, store: broken });
    expect((await wikibooks.explanationFor(index, [K0, K1, K2]))?.title).toBe(P2.title);
  });

  it('gives undefined with no page on the path, without a request', async () => {
    const f = fake();
    await expect(createWikibooks(f.deps).explanationFor(index, [K0])).resolves.toBeUndefined();
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe('ExplanationLoader', () => {
  it('shows only the latest load, and nothing after it stops', async () => {
    const resolvers = new Map<string, (e: Explanation) => void>();
    const signals = new Map<string, AbortSignal | undefined>();
    const service = {
      explanation: (title: string, signal?: AbortSignal) => {
        signals.set(title, signal);
        return new Promise<Explanation | undefined>((resolve) => resolvers.set(title, resolve));
      },
      explanationFor: async () => undefined,
    };
    const shown: string[] = [];
    const loader = new ExplanationLoader(service, (title) => shown.push(title));
    const result = (title: string): Explanation => ({ title, url: '', historyUrl: '', excerpt: 'Sentence one.', lastrevid: 1, fetched: T0 });
    loader.load(P1.title);
    loader.load(P2.title);
    // The first load was replaced: its request is no longer wanted and its result is dropped.
    expect(signals.get(P1.title)?.aborted).toBe(true);
    resolvers.get(P1.title)?.(result(P1.title));
    resolvers.get(P2.title)?.(result(P2.title));
    await vi.waitFor(() => expect(shown).toEqual([P2.title]));
    loader.load(P1.title);
    loader.stop();
    expect(signals.get(P1.title)?.aborted).toBe(true);
    resolvers.get(P1.title)?.(result(P1.title));
    await new Promise((r) => setTimeout(r, 10));
    expect(shown).toEqual([P2.title]);
  });
});
