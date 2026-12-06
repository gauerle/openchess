import { gameDataLine, type OpeningData, type PositionKey } from '@opening-trainer/core';
import indexUrl from '../../../../data/wikibooks/index.json?url';
import { now } from '../clock';
import { db, type Explanation } from '../data/db';

/*
 * Wikibooks "Chess Opening Theory" excerpts (DIRECTIVES.md §6, breadboard N11): the shipped index
 * (`data/wikibooks/index.json`, built by `packages/core/scripts/wikibooks-index.ts`) maps page
 * titles to positions; the page text is fetched live from the MediaWiki API (`origin=*`, the
 * `Api-User-Agent` header, one request at a time), shown only with its credit, and kept in
 * IndexedDB by title. Nothing here throws into the UI: a failed request gives `undefined`.
 */

export const WIKIBOOKS_API = 'https://en.wikibooks.org/w/api.php';
const WIKI = 'https://en.wikibooks.org/wiki/';
const INDEX_PHP = 'https://en.wikibooks.org/w/index.php';
export const API_USER_AGENT = 'OpeningTrainer/0.1 (open-source chess opening trainer)';
/** Pages with less wikitext than this (bytes) are stubs, skipped (DIRECTIVES.md §6). */
export const STUB_BYTES = 300;
export const EXCERPT_CHARS = 1500;
/** A request that has not answered by then counts as failed (requests go one at a time). */
export const REQUEST_TIMEOUT_MS = 10_000;

/** One page of the index: the title as the API gives it, its position, its wikitext length (bytes). */
export interface IndexPage {
  title: string;
  key: PositionKey;
  length: number;
}

export interface WikibooksIndex {
  source: string;
  built: string;
  /** Sorted by key, then title. */
  pages: IndexPage[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The index file's contents, or `undefined` when it does not have the index's shape. */
export function parseIndex(json: unknown): WikibooksIndex | undefined {
  if (!isRecord(json) || typeof json.source !== 'string' || typeof json.built !== 'string' || !Array.isArray(json.pages)) {
    return undefined;
  }
  const pages: IndexPage[] = [];
  for (const p of json.pages as unknown[]) {
    if (!isRecord(p) || typeof p.title !== 'string' || typeof p.key !== 'string' || typeof p.length !== 'number') return undefined;
    pages.push({ title: p.title, key: p.key as PositionKey, length: p.length });
  }
  return { source: json.source, built: json.built, pages };
}

let loadedIndex: Promise<WikibooksIndex | undefined> | undefined;

/** The shipped index, fetched once; `undefined` when it cannot be loaded. */
export function wikibooksIndex(): Promise<WikibooksIndex | undefined> {
  loadedIndex ??= fetch(indexUrl)
    .then((response) => (response.ok ? response.json() : undefined))
    .then(parseIndex, () => undefined)
    .then((index) => {
      if (!index) loadedIndex = undefined;
      return index;
    });
  return loadedIndex;
}

/** A title as it appears in a link: spaces become underscores. */
const linkTitle = (title: string): string => title.replaceAll(' ', '_');

export function pageUrl(title: string): string {
  return WIKI + linkTitle(title).split('/').map(encodeURIComponent).join('/');
}

/** The page's history: its authors (the CC BY-SA credit). */
export function historyUrl(title: string): string {
  return `${INDEX_PHP}?title=${encodeURIComponent(linkTitle(title))}&action=history`;
}

const HEADING = /^=+[^=\n].*=+[ \t]*$/m;

/**
 * Where sentences end in `text`: after `.`, `!` or `?` (and any closing quote or bracket) followed
 * by a space or the end; a period after a digit (a numbered item, "1.") is not an end.
 */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  const pattern = /[.!?]["'”’)\]]*(?=\s|$)/g;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m[0].startsWith('.') && /\d/.test(text[m.index - 1] ?? '')) continue;
    ends.push(m.index + m[0].length);
  }
  return ends;
}

/**
 * The excerpt of a plain-text extract (`explaintext`, headings as "== … =="): the text after the
 * first heading up to the next heading of any level, with blank lines between paragraphs, cut at
 * the last sentence end within `maxChars` (else at a word, with "…"). Empty when there is no
 * heading or nothing under it.
 */
export function excerptFrom(extract: string, maxChars = EXCERPT_CHARS): string {
  const first = HEADING.exec(extract);
  if (!first) return '';
  const rest = extract.slice(first.index + first[0].length);
  const next = HEADING.exec(rest);
  const section = (next ? rest.slice(0, next.index) : rest)
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .join('\n\n');
  if (section.length <= maxChars) return section;
  const end = sentenceEnds(section)
    .filter((e) => e <= maxChars)
    .at(-1);
  if (end !== undefined) return section.slice(0, end).trim();
  const cut = section.slice(0, maxChars - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > 0 ? cut.slice(0, space) : cut).trim()}…`;
}

const byKey = new WeakMap<WikibooksIndex, Map<PositionKey, IndexPage>>();

/** The index's page for each position: of the pages that are not stubs, the longest (then the first by title). */
function pagesByKey(index: WikibooksIndex): Map<PositionKey, IndexPage> {
  let map = byKey.get(index);
  if (!map) {
    map = new Map();
    for (const page of index.pages) {
      if (page.length < STUB_BYTES) continue;
      const kept = map.get(page.key);
      if (!kept || page.length > kept.length) map.set(page.key, page);
    }
    byKey.set(index, map);
  }
  return map;
}

/**
 * The page for the last position of `path` (the positions from the start to the one on the
 * board): the last position on the path with a page that is not a stub; `exact` when that is the
 * last position itself.
 */
export function pageFor(index: WikibooksIndex, path: readonly PositionKey[]): { page: IndexPage; exact: boolean } | undefined {
  const pages = pagesByKey(index);
  for (let i = path.length - 1; i >= 0; i--) {
    const page = pages.get(path[i]!);
    if (page) return { page, exact: i === path.length - 1 };
  }
  return undefined;
}

/**
 * A position's own page, or the nearest earlier page; with the game-data line, shown when the
 * position has no page (or its excerpt cannot be loaded).
 */
export type PositionExplanation =
  | { kind: 'page'; page: IndexPage; gameData?: string }
  | { kind: 'none'; nearest?: IndexPage; gameData?: string };

/**
 * What the Wikibooks panel shows for the last position of `path`: its page, or, when it has none,
 * the nearest earlier page and the game-data line (DIRECTIVES.md §6 display rules). With no index
 * (it could not be loaded) no position has a page.
 */
export function explainPosition(
  index: WikibooksIndex | undefined,
  data: OpeningData,
  path: readonly PositionKey[],
): PositionExplanation {
  const found = index && pageFor(index, path);
  const last = path.at(-1);
  const gameData = last === undefined ? undefined : gameDataLine(data, last, path.length - 1);
  const line = gameData ? { gameData } : {};
  if (found?.exact) return { kind: 'page', page: found.page, ...line };
  return { kind: 'none', ...(found ? { nearest: found.page } : {}), ...line };
}

/** Where explanations are kept (`db.explanations`), by title. */
export interface ExplanationStore {
  get(title: string): Promise<Explanation | undefined>;
  put(explanation: Explanation): Promise<unknown>;
}

export interface WikibooksDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  store: ExplanationStore;
  /** The time now (ms): when an excerpt was fetched. */
  now: () => number;
}

export interface Wikibooks {
  /**
   * The explanation of `pageFor(index, path)`'s page: from the store, else fetched (one request at
   * a time) and stored. `undefined` with no page, or when the request fails; never rejects.
   */
  explanationFor(index: WikibooksIndex, path: readonly PositionKey[]): Promise<Explanation | undefined>;
}

function requestUrl(title: string): string {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'extracts|info',
    explaintext: '1',
    exsectionformat: 'wiki',
    titles: title,
    origin: '*',
  });
  return `${WIKIBOOKS_API}?${params}`;
}

/** The page's extract and revision from the API's answer, or `undefined` for a missing page or another shape. */
function parsePage(json: unknown): { extract: string; lastrevid: number } | undefined {
  if (!isRecord(json) || !isRecord(json.query) || !Array.isArray(json.query.pages)) return undefined;
  const page: unknown = json.query.pages[0];
  if (!isRecord(page) || page.missing || typeof page.extract !== 'string' || typeof page.lastrevid !== 'number') return undefined;
  return { extract: page.extract, lastrevid: page.lastrevid };
}

export function createWikibooks(deps: WikibooksDeps): Wikibooks {
  let queue: Promise<unknown> = Promise.resolve();
  const pending = new Map<string, Promise<Explanation | undefined>>();

  const request = async (title: string): Promise<Explanation | undefined> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await deps.fetch(requestUrl(title), {
        headers: { 'Api-User-Agent': API_USER_AGENT },
        signal: controller.signal,
      });
      if (!response.ok) return undefined;
      const page = parsePage(await response.json());
      if (!page) return undefined;
      return {
        title,
        url: pageUrl(title),
        historyUrl: historyUrl(title),
        excerpt: excerptFrom(page.extract),
        lastrevid: page.lastrevid,
        fetched: deps.now(),
      };
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };

  /** Queued behind every earlier request. */
  const fetchQueued = (title: string): Promise<Explanation | undefined> => {
    const result = queue.then(() => request(title));
    queue = result;
    return result;
  };

  const load = async (title: string): Promise<Explanation | undefined> => {
    const kept = await deps.store.get(title).catch(() => undefined);
    if (kept) return kept;
    const fetched = await fetchQueued(title);
    if (fetched) await deps.store.put(fetched).catch(() => undefined);
    return fetched;
  };

  return {
    async explanationFor(index, path) {
      const found = pageFor(index, path);
      if (!found) return undefined;
      const title = found.page.title;
      let result = pending.get(title);
      if (!result) {
        result = load(title).finally(() => pending.delete(title));
        pending.set(title, result);
      }
      return result;
    },
  };
}

let shared: Wikibooks | undefined;

/** The app's Wikibooks service (the browser's `fetch`, `db.explanations`, time from `clock.ts`). */
export function wikibooks(): Wikibooks {
  shared ??= createWikibooks({ fetch: (url, init) => fetch(url, init), store: db.explanations, now });
  return shared;
}
