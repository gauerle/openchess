import type { OpeningData, PositionKey } from '@opening-trainer/core';
import { useEffect, useState, type ReactNode } from 'react';
import type { Explanation } from '../data/db';
import type { MissView } from '../drill';
import {
  EXCERPT_CHARS,
  ExplanationLoader,
  explainPosition,
  missExplanations,
  pageUrl,
  SHORT_EXCERPT_CHARS,
  shorten,
  wikibooks,
  wikibooksIndex,
  type PositionExplanation,
  type WikibooksIndex,
} from '../services/wikibooks';

const LICENCE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';

/** A link that opens in a new tab. */
function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline hover:text-stone-900">
      {children}
    </a>
  );
}

export type IndexState = { status: 'loading' } | { status: 'ready'; index: WikibooksIndex | undefined };

/** The shipped Wikibooks index; `undefined` in `ready` when it could not be loaded. */
export function useWikibooksIndex(): IndexState {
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

/** The explanation of the page `title`, loaded live; `undefined` while loading. */
function useExplanation(title: string | undefined): { title: string; explanation: Explanation | undefined } | undefined {
  const [loaded, setLoaded] = useState<{ title: string; explanation: Explanation | undefined }>();
  useEffect(() => {
    if (title === undefined) return;
    // Only the latest page's result is shown; a page no longer wanted leaves the request queue.
    const loader = new ExplanationLoader(wikibooks(), (t, explanation) => setLoaded({ title: t, explanation }));
    loader.load(title);
    return () => loader.stop();
  }, [title]);
  return loaded?.title === title ? loaded : undefined;
}

/**
 * One position's explanation (DIRECTIVES.md §6): the first sentences of its page (about
 * `maxChars`), "Read more on Wikibooks" and the credit; or, with no page for this exact position,
 * says so, links the nearest page and shows the game-data line.
 */
function ExplanationBlock({ content, maxChars }: { content: PositionExplanation; maxChars: number }) {
  const title = content.kind === 'page' ? content.page.title : undefined;
  const loaded = useExplanation(title);
  const gameData = content.gameData && <p className="text-stone-700">{content.gameData}</p>;

  if (content.kind === 'unavailable') {
    return (
      <>
        <p>Explanations could not be loaded.</p>
        {gameData}
      </>
    );
  }
  if (content.kind === 'none') {
    return (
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
  }
  const link = <External href={pageUrl(content.page.title)}>{content.page.title}</External>;
  if (!loaded) return <p className="text-stone-600">Loading the Wikibooks page…</p>;
  const e = loaded.explanation;
  if (!e) {
    // Offline, or the request failed with nothing kept.
    return (
      <>
        <p>Could not load the Wikibooks page {link}.</p>
        {gameData}
      </>
    );
  }
  if (!e.excerpt) {
    return (
      <>
        <p>The Wikibooks page {link} has no text to show here.</p>
        {gameData}
      </>
    );
  }
  return (
    <>
      <blockquote data-testid="wikibooks-excerpt" className="space-y-2 border-l-2 border-stone-300 pl-3">
        {shorten(e.excerpt, maxChars)
          .split('\n\n')
          .map((paragraph, i) => (
            <p key={i} className="whitespace-pre-line">
              {paragraph}
            </p>
          ))}
      </blockquote>
      <p>
        <External href={e.url}>Read more on Wikibooks</External>
      </p>
      <p data-testid="wikibooks-credit" className="text-xs text-stone-600">
        Shortened from Wikibooks: <External href={e.url}>{e.title}</External> ·{' '}
        <External href={e.historyUrl}>history</External> · <External href={LICENCE_URL}>CC BY-SA 4.0</External>
      </p>
    </>
  );
}

const PANEL = 'space-y-2 rounded border border-stone-200 p-3 text-sm';

interface WikibooksPanelProps {
  data: OpeningData;
  index: IndexState;
  /** The positions from the start to the one explained. */
  path: readonly PositionKey[];
}

/** The Wikibooks panel of a lesson (breadboard U19): the page of the position after the move taught. */
export function WikibooksPanel({ data, index, path }: WikibooksPanelProps) {
  if (index.status === 'loading') return null;
  return (
    <section data-testid="wikibooks" aria-label="Explanation" className={PANEL}>
      <ExplanationBlock content={explainPosition(index.index, data, path)} maxChars={EXCERPT_CHARS} />
    </section>
  );
}

interface MissesPanelProps {
  data: OpeningData;
  index: IndexState;
  misses: readonly MissView[];
}

/**
 * The misses of a review item, once it has ended (DIRECTIVES.md 1.12 §6): for each, the page after
 * your move, then, shorter, the page after the move you played (left out when it is the same page).
 */
export function MissesPanel({ data, index, misses }: MissesPanelProps) {
  if (index.status === 'loading') return null;
  return (
    <>
      {misses.map((miss, i) => {
        const { yours, played } = missExplanations(index.index, data, miss.yours.path, miss.played.path);
        return (
          <section key={i} data-testid="wikibooks" aria-label={miss.yours.text} className={PANEL}>
            <p className="font-medium">{miss.yours.text}</p>
            <ExplanationBlock content={yours} maxChars={EXCERPT_CHARS} />
            {played && (
              <>
                <p className="pt-2 font-medium">{miss.played.text}</p>
                <ExplanationBlock content={played} maxChars={SHORT_EXCERPT_CHARS} />
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
