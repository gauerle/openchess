import { aboutOneIn, nameLabel, reasonText, type OpeningData, type Side } from '@opening-trainer/core';
import { useMemo } from 'react';
import type { EcoData } from '../data/eco';
import { acceptedSans, cardsInLessons, defaultSide, movesText, sideCards, useRepertoire } from '../data/repertoire-store';
import { buildRoute } from '../routes';
import { SideToggle } from './SideToggle';

interface RepertoireProps {
  data: OpeningData;
  eco: EcoData;
  /** The side from the route (`#/repertoire?side=black`), if any. */
  side?: Side;
  go: (route: string) => void;
}

const SIDE_NAME: Record<Side, string> = { white: 'White', black: 'Black' };

/** Your repertoire for one side: the picks, then every card in repertoire order with its reason. */
export function Repertoire({ data, eco, side: routeSide, go }: RepertoireProps) {
  const view = useRepertoire(data, eco.graph);
  const side: Side = routeSide ?? (view ? defaultSide(view.picks) : 'white');
  const cards = useMemo(() => (view ? sideCards(view.rep, side) : []), [view, side]);

  if (!view) return <p>Loading your repertoire…</p>;

  const picks = view.picks.filter((p) => p.side === side);
  const lessons = view.lessons.filter((l) => l.side === side).length;

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Repertoire</h1>
      <SideToggle label="Side" side={side} onChange={(s) => go(`/repertoire?side=${s}`)} />
      {picks.length === 0 ? (
        <p>
          No openings picked for {SIDE_NAME[side]} yet.{' '}
          <a href="#/openings" className="text-amber-800 underline">
            Pick an opening
          </a>
        </p>
      ) : (
        <>
          <div>
            <h2 className="text-sm text-stone-600">Your picks as {SIDE_NAME[side]}</h2>
            <ul>
              {picks.map((p) => (
                <li key={p.id}>
                  <span className="mr-2 font-mono text-sm text-stone-500">{p.eco}</span>
                  {p.name}
                </li>
              ))}
            </ul>
          </div>
          <p>{cardsInLessons(cards.length, lessons)}</p>
          <ol className="divide-y divide-stone-200">
            {cards.map((card) => {
              const sans = acceptedSans(card);
              return (
                <li key={card.key} data-key={card.key} className="space-y-1 py-3">
                  <p className="font-medium">{nameLabel(card.name)}</p>
                  <p className="font-mono text-sm text-stone-600">{movesText([...card.path, { san: sans[0] ?? '' }])}</p>
                  <p>
                    Your move: <span className="font-semibold">{sans.join(', ')}</span>
                  </p>
                  <p className="text-sm text-stone-700">Reached in {aboutOneIn(card.reach)} (from game data)</p>
                  <p className="text-sm text-stone-700">{reasonText(card.reason, data.meta, view.picks)}</p>
                  <p className="text-sm">
                    <a href={`#${buildRoute(side, card.path.map((m) => m.uci))}`} className="text-amber-800 underline">
                      Build from here
                    </a>
                  </p>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
