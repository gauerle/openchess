import type { OpeningData, PositionKey } from '@opening-trainer/core';
import { useEffect, useState, type ReactNode } from 'react';
import type { Explanation } from '../data/db';
import { explainPosition, pageUrl, wikibooks, wikibooksIndex, type WikibooksIndex } from '../services/wikibooks';

const LICENCE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';

/** A link that opens in a new tab. */
function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline hover:text-stone-900">
      {children}
    </a>
  );
}

type IndexState = { status: 'loading' } | { status: 'ready'; index: WikibooksIndex | undefined };

/** The shipped Wikibooks index; `undefined` in `ready` when it could not be loaded. */
function useWikibooksIndex(): IndexState {
  const [state, setState] = useState<IndexState>({ status: 'loading' });
  useEffect(() => {
    let cancelled = false;
    void wikibooksIndex().then((index) => !cancelled && setState({ status: 'ready', index }));
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

interface WikibooksPanelProps {
  data: OpeningData;
  /** The positions from the start to the one on the board. */
  path: readonly PositionKey[];
}

/**
 * The Wikibooks panel for the position on the board (DIRECTIVES.md §6, breadboard U19): the page's
 * excerpt, fetched live, with its credit (title, page link, history link, "CC BY-SA 4.0"); with no
 * page for this exact position, says so, links the nearest page and shows the game-data line.
 */
export function WikibooksPanel({ data, path }: WikibooksPanelProps) {
  const indexState = useWikibooksIndex();
  const index = indexState.status === 'ready' ? indexState.index : undefined;
  const content = explainPosition(index, data, path);
  const title = content.kind === 'page' ? content.page.title : undefined;
  const [loaded, setLoaded] = useState<{ title: string; explanation: Explanation | undefined }>();

  useEffect(() => {
    if (!index || title === undefined) return;
    let cancelled = false;
    void wikibooks()
      .explanationFor(index, path)
      .then((explanation) => !cancelled && setLoaded({ title, explanation }));
    return () => {
      cancelled = true;
    };
    // Not `path`: the page's title stands for it (the same title gives the same explanation).
  }, [index, title]);

  if (indexState.status === 'loading') return null;

  const gameData = content.gameData && <p className="text-stone-700">{content.gameData}</p>;
  let body: ReactNode;
  if (content.kind === 'none') {
    body = (
      <>
        <p>
          No explanation for this position.
          {content.nearest && (
            <>
              {' '}
              Nearest: <External href={pageUrl(content.nearest.title)}>{content.nearest.title}</External>
            </>
          )}
        </p>
        {gameData}
      </>
    );
  } else if (loaded?.title !== content.page.title) {
    body = <p className="text-stone-600">Loading the Wikibooks page…</p>;
  } else if (!loaded.explanation?.excerpt) {
    // Offline, a failed request, or a page with no text under its first heading.
    body = (
      <>
        <p>
          Could not load the Wikibooks page{' '}
          <External href={pageUrl(content.page.title)}>{content.page.title}</External>.
        </p>
        {gameData}
      </>
    );
  } else {
    const e = loaded.explanation;
    body = (
      <>
        <blockquote data-testid="wikibooks-excerpt" className="space-y-2 border-l-2 border-stone-300 pl-3">
          {e.excerpt.split('\n\n').map((paragraph, i) => (
            <p key={i} className="whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </blockquote>
        <p data-testid="wikibooks-credit" className="text-xs text-stone-600">
          From Wikibooks: <External href={e.url}>{e.title}</External> · <External href={e.historyUrl}>history</External> ·{' '}
          <External href={LICENCE_URL}>CC BY-SA 4.0</External>
        </p>
      </>
    );
  }
  return (
    <section data-testid="wikibooks" aria-label="Explanation" className="space-y-2 rounded border border-stone-200 p-3 text-sm">
      {body}
    </section>
  );
}
