import 'fake-indexeddb/auto';
import { keyAfterMoves, openingDataFromRows, type OpeningData, type PositionKey } from '@opening-trainer/core';
import { describe, expect, it, vi } from 'vitest';
import type { Explanation } from '../data/db';
import {
  createWikibooks,
  excerptFrom,
  explainPosition,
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

const EXTRACT = [
  '',
  'Lead sentence.',
  '',
  '== Heading one ==',
  'Sentence one. Sentence two.',
  '',
  '',
  'Sentence three.',
  '',
  '=== Heading two ===',
  'Sentence four.',
  '',
  '== Heading three ==',
  'Sentence five.',
].join('\n');

describe('excerptFrom', () => {
  it('takes the text after the first heading, up to the next heading', () => {
    expect(excerptFrom(EXTRACT)).toBe('Sentence one. Sentence two.\n\nSentence three.');
  });

  it('cuts at the last sentence end that fits', () => {
    expect(excerptFrom(EXTRACT, 30)).toBe('Sentence one. Sentence two.');
    expect(excerptFrom(EXTRACT, 20)).toBe('Sentence one.');
  });

  it('does not end a sentence at a numbered item', () => {
    const text = '== Heading ==\nStep 1. Then one more. And a last one.';
    expect(excerptFrom(text, 25)).toBe('Step 1. Then one more.');
    expect(excerptFrom(text, 15)).toBe('Step 1. Then…');
  });

  it('cuts at a word with an ellipsis when no sentence end fits', () => {
    expect(excerptFrom('== Heading ==\nWordone wordtwo wordthree wordfour.', 20)).toBe('Wordone wordtwo…');
  });

  it('is empty when the text has no heading or nothing under it', () => {
    expect(excerptFrom('Sentence one.')).toBe('');
    expect(excerptFrom('== Heading one ==\n\n== Heading two ==\nSentence one.')).toBe('');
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
      gameData: 'Next move at your level: 2.Nf3 in 100% of games (from game data)',
    });
  });

  it('names the nearest page and gives the game-data line when the position has none', () => {
    expect(explainPosition(index, data, [K0, K1, K2, K3])).toEqual({
      kind: 'none',
      nearest: P2,
      gameData: 'Next move at your level: 2…d6 in 100% of games (from game data)',
    });
    expect(explainPosition(undefined, data, [K0])).toEqual({ kind: 'none' });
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
  return { deps: { fetch, store, now: () => T0 }, fetch, stored };
}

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
      excerpt: 'Sentence one. Sentence two.\n\nSentence three.',
      lastrevid: 42,
      fetched: T0,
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
    expect(new Headers(init.headers).get('Api-User-Agent')).toBe('OpeningTrainer/0.1 (open-source chess opening trainer)');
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
