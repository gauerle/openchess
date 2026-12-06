import { gameDataLine, type OpeningData, type PositionKey } from '@opening-trainer/core';
import indexUrl from '../../../../data/wikibooks/index.json?url';
import { now } from '../clock';
import { db, type Explanation } from '../data/db';
import { MIN_GAMES } from '../data/settings';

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
export const API_USER_AGENT = 'OpeningTrainer/0.1 (open-source chess opening trainer; https://github.com/gauerle/openchess)';
/** Pages with less wikitext than this (bytes) are stubs, skipped (DIRECTIVES.md §6). */
export const STUB_BYTES = 300;
/** Excerpts are short (DIRECTIVES.md 1.12 §6): about this many characters, cut at a sentence end. */
export const EXCERPT_CHARS = 300;
/** The second excerpt after a miss (the move you played) is shorter. */
export const SHORT_EXCERPT_CHARS = 150;
/** A request that has not answered by then counts as failed (requests go one at a time). */
export const REQUEST_TIMEOUT_MS = 10_000;
/** A kept page older than this is fetched again (its text is kept if that fails). */
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * The version of `excerptFrom` that made a stored excerpt: a record from another version (or
 * none, Task 14's first version) is treated as missing.
 */
export const PARSER_VERSION = 2;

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

/** Sections that hold no prose to quote (MediaWiki headings, compared in lower case). */
const SKIPPED_SECTIONS = new Set(['theory table', 'statistics', 'references', 'see also', 'external links', 'further reading']);

interface Section {
  /** `undefined` for the lead, the text before the first heading. */
  heading?: string;
  text: string;
}

/** The lead and the sections of a plain-text extract, split at every heading line ("== … ==" of any level). */
function sections(extract: string): Section[] {
  const result: Section[] = [{ text: '' }];
  for (const line of extract.split('\n')) {
    const heading = /^(=+)\s*(.*?)\s*\1\s*$/.exec(line);
    if (heading?.[2]) result.push({ heading: heading[2], text: '' });
    else result[result.length - 1]!.text += `${line}\n`;
  }
  return result.map((section) => ({
    ...section,
    text: section.text
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length > 0)
      .join('\n\n'),
  }));
}

/**
 * The page's text to quote from: the lead when it has one, else the first section with text
 * (any heading level) that is not a theory table, statistics or a list of links. Empty when there
 * is none.
 */
export function pageText(extract: string): string {
  const [lead, ...rest] = sections(extract);
  if (lead?.text) return lead.text;
  return rest.find((s) => s.text && !SKIPPED_SECTIONS.has((s.heading ?? '').toLowerCase()))?.text ?? '';
}

/**
 * Where sentences end in `text`: after one `.`, `!` or `?` (and any closing quote or bracket)
 * followed by a space or the end. Not after a run such as "...", "!?", "?!", "!!" or "??"; not a
 * period after a digit (a move number "3." or "3...", a numbered item); not "e.g." or "i.e.".
 */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  const pattern = /[.!?]+["'”’)\]]*(?=\s|$)/g;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const marks = /^[.!?]+/.exec(m[0])?.[0] ?? '';
    const before = text.slice(0, m.index);
    if (marks.length > 1) continue;
    if (marks === '.' && (/\d$/.test(before) || /\b(?:e\.g|i\.e)$/i.test(before))) continue;
    ends.push(m.index + m[0].length);
  }
  return ends;
}

/**
 * The start of `text` up to the last sentence end within `maxChars`; when even the first sentence
 * is longer, cut at a word with "…". The whole text when it fits.
 */
export function shorten(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const end = sentenceEnds(text)
    .filter((e) => e <= maxChars)
    .at(-1);
  if (end !== undefined) return text.slice(0, end).trim();
  const cut = text.slice(0, maxChars - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > 0 ? cut.slice(0, space) : cut).trim()}…`;
}

/**
 * The excerpt of a plain-text extract (`explaintext`, headings as "== … =="): the first sentences
 * of `pageText`, about `maxChars` (DIRECTIVES.md 1.12 §6). Empty when the page has no text to quote.
 */
export function excerptFrom(extract: string, maxChars = EXCERPT_CHARS): string {
  return shorten(pageText(extract), maxChars);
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
 * What a Wikibooks panel shows for a position: its own page; or no page, with the nearest earlier
 * page if any; or `unavailable` when the index could not be loaded. Each with the game-data line,
 * shown when there is no excerpt.
 */
export type PositionExplanation =
  | { kind: 'page'; page: IndexPage; gameData?: string }
  | { kind: 'none'; nearest?: IndexPage; gameData?: string }
  | { kind: 'unavailable'; gameData?: string };

/**
 * What the Wikibooks panel shows for the last position of `path`: its page, or, when it has none,
 * the nearest earlier page and the game-data line (DIRECTIVES.md §6 display rules).
 */
export function explainPosition(
  index: WikibooksIndex | undefined,
  data: OpeningData,
  path: readonly PositionKey[],
): PositionExplanation {
  const last = path.at(-1);
  const gameData = last === undefined ? undefined : gameDataLine(data, last, path.length - 1, MIN_GAMES);
  const line = gameData ? { gameData } : {};
  if (!index) return { kind: 'unavailable', ...line };
  const found = pageFor(index, path);
  if (found?.exact) return { kind: 'page', page: found.page, ...line };
  return { kind: 'none', ...(found ? { nearest: found.page } : {}), ...line };
}

/** The page an explanation shows or links: its own, or the nearest. */
function shownTitle(e: PositionExplanation): string | undefined {
  return e.kind === 'page' ? e.page.title : e.kind === 'none' ? e.nearest?.title : undefined;
}

/**
 * The explanations after a miss (DIRECTIVES.md 1.12 §6): the position after your move, then the
 * position after the move you played; the second is left out when it would show the same page as
 * the first (its nearest page is your move's page), or when the index could not be loaded.
 */
export function missExplanations(
  index: WikibooksIndex | undefined,
  data: OpeningData,
  yours: readonly PositionKey[],
  played: readonly PositionKey[],
): { yours: PositionExplanation; played?: PositionExplanation } {
  const first = explainPosition(index, data, yours);
  const second = explainPosition(index, data, played);
  const same = second.kind === 'unavailable' || (shownTitle(second) !== undefined && shownTitle(second) === shownTitle(first));
  return same ? { yours: first } : { yours: first, played: second };
}

/** Where explanations are kept (`db.explanations`), by title. */
export interface ExplanationStore {
  get(title: string): Promise<Explanation | undefined>;
  put(explanation: Explanation): Promise<unknown>;
}

export interface WikibooksDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  store: ExplanationStore;
  /** The time now (ms): when an excerpt was fetched, and whether a kept one is too old. */
  now: () => number;
}

export interface Wikibooks {
  /**
   * The explanation of the page `title`: from the store when it is from this parser version and
   * at most 30 days old, else fetched (one request at a time) and stored, or the stored one when
   * the request fails. An excerpt can be empty (the page has no text to quote): such a result is
   * kept in memory only. `undefined` when the request fails with nothing stored; never rejects.
   * Aborting `signal` before the request starts drops it from the queue (unless another caller
   * still wants the page); a request in flight is not aborted.
   */
  explanation(title: string, signal?: AbortSignal): Promise<Explanation | undefined>;
  /** The explanation of `pageFor(index, path)`'s page (`undefined` with no page). */
  explanationFor(index: WikibooksIndex, path: readonly PositionKey[], signal?: AbortSignal): Promise<Explanation | undefined>;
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

/** A queued request for one page, shared by every caller that wants it. */
interface Job {
  wanted: number;
  result: Promise<Explanation | undefined>;
}

export function createWikibooks(deps: WikibooksDeps): Wikibooks {
  let queue: Promise<unknown> = Promise.resolve();
  const jobs = new Map<string, Job>();
  /** Pages with no text to quote: not stored, so kept here for the session. */
  const empty = new Map<string, Explanation>();

  const fresh = (e: Explanation | undefined): e is Explanation => e !== undefined && deps.now() - e.fetched <= MAX_AGE_MS;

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
        parser: PARSER_VERSION,
      };
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };

  /** Queued behind every earlier request; skipped when nobody wants it any more by its turn. */
  const queued = (title: string, signal?: AbortSignal): Promise<Explanation | undefined> => {
    let job = jobs.get(title);
    if (!job) {
      const created: Job = { wanted: 0, result: Promise.resolve(undefined) };
      created.result = queue
        .then(() => (created.wanted > 0 ? request(title) : undefined))
        .finally(() => jobs.delete(title));
      queue = created.result;
      jobs.set(title, created);
      job = created;
    }
    const wanting = job;
    wanting.wanted++;
    signal?.addEventListener('abort', () => wanting.wanted--, { once: true });
    return wanting.result;
  };

  const explanation = async (title: string, signal?: AbortSignal): Promise<Explanation | undefined> => {
    if (signal?.aborted) return undefined;
    const stored = await deps.store.get(title).catch(() => undefined);
    const kept = stored?.parser === PARSER_VERSION && stored.excerpt ? stored : undefined;
    if (fresh(kept)) return kept;
    const known = empty.get(title);
    if (fresh(known)) return known;
    if (signal?.aborted) return undefined;
    const fetched = await queued(title, signal);
    if (!fetched) return kept;
    if (fetched.excerpt) await deps.store.put(fetched).catch(() => undefined);
    else empty.set(title, fetched);
    return fetched;
  };

  return {
    explanation,
    async explanationFor(index, path, signal) {
      const found = pageFor(index, path);
      return found ? explanation(found.page.title, signal) : undefined;
    },
  };
}

/**
 * Hands the latest load's result to `show`, and only that one: a load replaced by a later one, or
 * stopped (the panel went away), is dropped, and its queued request with it.
 */
export class ExplanationLoader {
  private current?: AbortController;

  constructor(
    private readonly service: Wikibooks,
    private readonly show: (title: string, explanation: Explanation | undefined) => void,
  ) {}

  load(title: string): void {
    this.current?.abort();
    const controller = new AbortController();
    this.current = controller;
    void this.service.explanation(title, controller.signal).then((explanation) => {
      if (this.current === controller) this.show(title, explanation);
    });
  }

  stop(): void {
    this.current?.abort();
    delete this.current;
  }
}

let shared: Wikibooks | undefined;

/** The app's Wikibooks service (the browser's `fetch`, `db.explanations`, time from `clock.ts`). */
export function wikibooks(): Wikibooks {
  shared ??= createWikibooks({ fetch: (url, init) => fetch(url, init), store: db.explanations, now });
  return shared;
}
