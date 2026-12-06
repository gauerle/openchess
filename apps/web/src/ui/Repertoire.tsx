import { aboutOneIn, nameLabel, reasonText, replay, type OpeningData, type Pick, type PositionKey, type Side } from '@opening-trainer/core';
import { useMemo, useRef, useState } from 'react';
import { dayStartOffset, now } from '../clock';
import type { EcoData } from '../data/eco';
import {
  acceptedSans,
  cardsInLessons,
  defaultSide,
  movesText,
  pickDropped,
  removePick,
  sideCards,
  useRepertoire,
} from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import { MIN_GAMES } from '../data/settings';
import { sessionSettings } from '../drill';
import { buildRoute } from '../routes';
import { EditFlow } from './edit-flow';
import { errorMessage } from './error-message';
import { SideToggle } from './SideToggle';

interface RepertoireProps {
  data: OpeningData;
  eco: EcoData;
  /** The side from the route (`#/repertoire?side=black`), if any. */
  side?: Side;
  go: (route: string) => void;
}

const SIDE_NAME: Record<Side, string> = { white: 'White', black: 'Black' };

/**
 * Your repertoire for one side: the picks, each of which can be removed (asking first when learned
 * cards would leave the repertoire, DIRECTIVES.md 1.16 §4.2), then every card in repertoire order
 * with its reason.
 */
export function Repertoire({ data, eco, side: routeSide, go }: RepertoireProps) {
  const view = useRepertoire(data, eco.graph);
  const log = useReviewLog(true);
  const side: Side = routeSide ?? (view ? defaultSide(view.picks) : 'white');
  const cards = useMemo(() => (view ? sideCards(view.rep, side) : []), [view, side]);
  const states = useMemo(
    () => view && log && (replay(log, sessionSettings(view.settings, dayStartOffset())) as ReadonlyMap<PositionKey, unknown>),
    [view, log],
  );
  const [, setTick] = useState(0);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string>();

  // The flow reads the latest repertoire and learned cards when asked.
  const latest = useRef({ view, states });
  latest.current = { view, states };
  const [flow] = useState(
    () =>
      new EditFlow<number>({
        learnedDropped: (pickId) => {
          const l = latest.current;
          return l.view && l.states ? pickDropped(data, eco.graph, l.view, l.states, pickId).length : 0;
        },
        save: (pickId) => removePick(pickId, now()),
      }),
  );

  if (!view) return <p>Loading your repertoire…</p>;

  /** Runs a step of the flow; the question and the buttons follow its state. */
  const run = (step: () => Promise<unknown>) => {
    setRemoving(true);
    setError(undefined);
    step()
      .catch((e: unknown) => setError(`Could not remove the pick: ${errorMessage(e)}`))
      .finally(() => {
        setRemoving(false);
        setTick((t) => t + 1);
      });
  };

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
            <ul className="space-y-1">
              {picks.map((p) => (
                <PickRow
                  key={p.id}
                  pick={p}
                  // While the log is read, the question could be skipped: wait.
                  disabled={!states || removing || flow.pending !== undefined}
                  question={flow.pending?.change === p.id ? flow.pending.text : undefined}
                  busy={removing}
                  onRemove={() => run(() => flow.request(p.id))}
                  onConfirm={() => run(() => flow.confirm())}
                  onCancel={() => {
                    flow.cancel();
                    setTick((t) => t + 1);
                  }}
                />
              ))}
            </ul>
            {error && (
              <p role="alert" className="text-red-700">
                {error}
              </p>
            )}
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
                  <p className="text-sm text-stone-700">{reasonText(card.reason, data.meta, view.picks, MIN_GAMES)}</p>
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

interface PickRowProps {
  pick: Pick;
  disabled: boolean;
  /** The question before a removal that drops learned cards, while it waits. */
  question?: string;
  busy: boolean;
  onRemove: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/** One pick with "Remove pick"; the question, with "Change it" and "Cancel", as in the line builder. */
function PickRow({ pick, disabled, question, busy, onRemove, onConfirm, onCancel }: PickRowProps) {
  return (
    <li className="space-y-2" data-pick={pick.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm text-stone-500">{pick.eco}</span>
        <span>{pick.name}</span>
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove pick ${pick.name} as ${SIDE_NAME[pick.side]}`}
          className="rounded border border-stone-300 px-2 py-0.5 text-sm hover:bg-stone-100 disabled:opacity-50"
        >
          Remove pick
        </button>
      </div>
      {question && (
        <div
          role="alertdialog"
          aria-label="Remove this pick?"
          data-testid="drop-warning"
          className="space-y-2 rounded border border-red-300 bg-red-50 p-3"
        >
          <p>{question}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className="rounded bg-red-700 px-3 py-1 text-white hover:bg-red-800 disabled:opacity-60"
            >
              Change it
            </button>
            <button type="button" onClick={onCancel} className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100">
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
