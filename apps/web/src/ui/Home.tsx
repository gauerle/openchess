import type { OpeningData } from '@opening-trainer/core';
import { useEffect, useMemo, useState } from 'react';
import { dayStartOffset, localDate, now } from '../clock';
import type { EcoData } from '../data/eco';
import { lastExport, lastExportText } from '../data/last-export';
import { dataLine } from '../data/meta';
import { count, useRepertoire } from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import { sessionSettings, todayCounts } from '../drill';
import { watchRefresh } from './refresh';

interface HomeProps {
  data: OpeningData;
  eco: EcoData;
}

/**
 * Today: the cards due now, the new cards the next session would introduce, the last export, and
 * the way into a session. The counts follow the clock: recomputed when the page becomes visible,
 * when the window gets focus, and every minute while visible (DIRECTIVES.md 1.16).
 */
export function Home({ data, eco }: HomeProps) {
  const view = useRepertoire(data, eco.graph);
  const log = useReviewLog(true);
  const [tick, setTick] = useState(0);
  useEffect(() => watchRefresh(() => setTick((t) => t + 1)), []);

  const counts = useMemo(() => {
    if (!view || !log) return undefined;
    return todayCounts(view.rep, view.lessons, log, sessionSettings(view.settings, dayStartOffset()), now());
    // `tick` is a dependency only so that the counts are recomputed at the new time.
  }, [view, log, tick]);
  // Read again on every render: an export on the Backup screen, or in another tab, shows here.
  const exported = lastExportText(lastExport(), localDate);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Today</h1>
      <p className="text-sm text-stone-600">{dataLine(data.meta)}</p>
      {!view || !log ? (
        <p>Loading your repertoire…</p>
      ) : view.rep.cards.size === 0 ? (
        <p>
          <a href="#/openings" className="text-amber-800 underline">
            Pick an opening
          </a>
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <p>{count(counts?.due ?? 0, 'card')} due</p>
            <p>{count(counts?.newLeft ?? 0, 'new card')} left today</p>
          </div>
          <p>
            <a href="#/drill" className="inline-block rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800">
              Start session
            </a>
          </p>
          <p>
            <a href="#/openings" className="text-amber-800 underline">
              Pick another opening
            </a>
          </p>
          <p className="text-sm text-stone-600" data-testid="last-export">
            {exported} ·{' '}
            <a href="#/backup" className="text-amber-800 underline">
              Back up
            </a>
          </p>
        </>
      )}
    </section>
  );
}
