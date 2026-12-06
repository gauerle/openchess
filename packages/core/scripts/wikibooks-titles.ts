import { keyAfterMoves, type PositionKey } from '../src/index';

/*
 * Wikibooks "Chess Opening Theory" page titles (DIRECTIVES.md §6): each title below the book's
 * root is a move order, one move per path segment ("Chess Opening Theory/1. e4/1...c5"). Shared
 * by the index script and the index test; pure, so the test can check the committed file.
 */

export const BOOK = 'Chess Opening Theory';
export const PREFIX = `${BOOK}/`;
export const SOURCE = 'https://en.wikibooks.org/wiki/Chess_Opening_Theory';

/** One page of `data/wikibooks/index.json`: the title as the API gives it, its position, its wikitext length (bytes). */
export interface IndexPage {
  title: string;
  key: PositionKey;
  length: number;
}

export interface WikibooksIndexFile {
  source: string;
  /** The day the index was built, YYYY-MM-DD. */
  built: string;
  /** Sorted by key, then title. */
  pages: IndexPage[];
}

/**
 * The SAN moves of a title, with `+` and `#` stripped (titles are inconsistent about them), or
 * `undefined` when a segment is not "{number}. {move}" or "{number}...{move}" (index pages such
 * as "ECO volume A"). Move numbers are not checked.
 */
export function titleMoves(title: string): string[] | undefined {
  if (!title.startsWith(PREFIX)) return undefined;
  const moves: string[] = [];
  for (const segment of title.slice(PREFIX.length).split('/')) {
    const match = /^\d+\.(?:\.\.)?\s*(\S+)$/.exec(segment.trim());
    if (!match?.[1]) return undefined;
    moves.push(match[1].replace(/[+#]/g, ''));
  }
  return moves.length > 0 ? moves : undefined;
}

/** The position a title's moves reach, or why the title does not replay. */
export function titleKey(title: string): { key: PositionKey } | { error: string } {
  const moves = titleMoves(title);
  if (!moves) return { error: 'not a move order' };
  const replayed = keyAfterMoves(moves);
  if (!replayed.ok) return { error: `move ${replayed.error.ply} (${replayed.error.san}): ${replayed.error.reason}` };
  return { key: replayed.value };
}

/** Index order: by key, then title (code-unit order, the same everywhere). */
export function comparePages(a: IndexPage, b: IndexPage): number {
  if (a.key !== b.key) return a.key < b.key ? -1 : 1;
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  return 0;
}
