import type { OpeningData } from '@opening-trainer/core';
import { useState } from 'react';
import { dayStartOffset, now } from '../clock';
import type { EcoData } from '../data/eco';
import { dataLine } from '../data/meta';
import { count, useRepertoire } from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import { sessionSettings, todayCounts } from '../drill';

interface HomeProps {
  data: OpeningData;
  eco: EcoData;
}

/** Today: the cards due now and the new cards left today, and the way into a session. */
export function Home({ data, eco }: HomeProps) {
  const view = useRepertoire(data, eco.graph);
  const log = useReviewLog(true);
  const [offset] = useState(dayStartOffset);

  const counts = view && log && todayCounts(view.rep, log, sessionSettings(view.settings, offset), now());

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
        </>
      )}
    </section>
  );
}
