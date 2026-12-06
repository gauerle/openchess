import {
  aboutOneIn,
  lineEnd,
  lineEndText,
  nextOpenBranch,
  positionView,
  reasonText,
  replay,
  type EcoGraph,
  type OpeningData,
  type PositionKey,
  type Side,
  type ViewMove,
} from '@opening-trainer/core';
import type { Key } from '@lichess-org/chessground/types';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dayStartOffset, now } from '../clock';
import type { EcoData } from '../data/eco';
import {
  acceptedSans,
  defaultSide,
  editAccepted,
  editedMoves,
  learnedDropped,
  useRepertoire,
  type AcceptedChange,
  type RepertoireView,
} from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import { MIN_GAMES, repertoireSettings } from '../data/settings';
import { moveText, sessionSettings } from '../drill';
import { buildRoute } from '../routes';
import { Board } from './Board';
import { noMovesText, replyText, yourMoveText } from './builder-text';
import { EditFlow } from './edit-flow';
import { errorMessage } from './error-message';
import { walkLine } from './line';
import { SideToggle } from './SideToggle';

interface LineBuilderProps {
  data: OpeningData;
  eco: EcoData;
  /** The side from the route (`#/build?side=black`), if any. */
  side?: Side;
  /** The line from the start, as UCI moves (`#/build?…&line=e2e4,c7c5`). */
  line: string[];
  go: (route: string) => void;
}

const SIDE_NAME: Record<Side, string> = { white: 'White', black: 'Black' };

/**
 * The line builder (DIRECTIVES.md §4.2 "Building by hand", breadboard P3.1): walk your tree from the
 * start or from a card, see each move's game statistics and evaluation, choose your move, and see
 * where the line stops. The line is held in the route, so "Back" and the browser's back agree.
 */
export function LineBuilder({ data, eco, side: routeSide, line, go }: LineBuilderProps) {
  const view = useRepertoire(data, eco.graph);
  const log = useReviewLog(true);
  const [offset] = useState(dayStartOffset);
  // Learned cards: those with a state in the replayed log (DIRECTIVES.md 1.14 §4.2).
  const states = useMemo(() => view && log && replay(log, sessionSettings(view.settings, offset)), [view, log, offset]);
  if (!view || !states) return <p>Loading your repertoire…</p>;
  return <Builder view={view} eco={eco.graph} states={states} side={routeSide ?? defaultSide(view.picks)} line={line} go={go} />;
}

interface BuilderProps {
  view: RepertoireView;
  eco: EcoGraph;
  states: ReadonlyMap<PositionKey, unknown>;
  side: Side;
  line: string[];
  go: (route: string) => void;
}

function Builder({ view, eco, states, side, line, go }: BuilderProps) {
  const { data, rep, settings } = view;
  // Keyed by the moves, so a new route with the same line keeps the walk (and the effect below quiet).
  const lineKey = line.join(',');
  const walked = useMemo(() => walkLine(lineKey === '' ? [] : lineKey.split(',')), [lineKey]);
  const key = walked.keys.at(-1)!;
  const ply = walked.moves.length;
  const here = useMemo(() => positionView(data, rep, side, key), [data, rep, side, key]);
  const end = useMemo(() => lineEnd(data, rep, side, key, repertoireSettings(settings)), [data, rep, side, key, settings]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [complete, setComplete] = useState(false);

  // The positions walked in this visit, per side, for "Next open branch".
  const seen = useRef<Record<Side, Set<PositionKey>>>({ white: new Set(), black: new Set() });
  useEffect(() => {
    for (const k of walked.keys) seen.current[side].add(k);
    setComplete(false);
  }, [walked, side]);

  const to = (ucis: string[]) => go(buildRoute(side, ucis));
  const ucis = walked.moves.map((m) => m.uci);
  const last = walked.moves.at(-1);
  const lastMove = last ? ([last.uci.slice(0, 2), last.uci.slice(2, 4)] as [Key, Key]) : undefined;

  const card = here.card;
  const accepted = card?.accepted ?? [];

  // Edits go through one flow that asks before dropping learned cards; it reads the latest
  // position and repertoire, and its question is dropped when you move elsewhere.
  const latest = useRef({ key, accepted, view, states });
  latest.current = { key, accepted, view, states };
  const [, setTick] = useState(0);
  const [flow] = useState(
    () =>
      new EditFlow({
        learnedDropped: (change) => {
          const l = latest.current;
          const base = l.view.accepted.get(l.key)?.moves ?? l.accepted;
          return learnedDropped(data, eco, l.view, l.states, l.key, editedMoves(base, change)).length;
        },
        save: (change) => editAccepted(latest.current.key, change, latest.current.accepted, now()).then(() => undefined),
      }),
  );
  useEffect(() => {
    flow.cancel();
    setTick((t) => t + 1);
  }, [flow, key, side]);

  const run = (action: () => Promise<unknown>) => {
    setSaving(true);
    setError(undefined);
    action().then(
      () => {
        setSaving(false);
        setTick((t) => t + 1);
      },
      (e: unknown) => {
        setSaving(false);
        setError(errorMessage(e));
        setTick((t) => t + 1);
      },
    );
  };
  const edit = (change: AcceptedChange) => run(() => flow.request(change));

  const openBranch = () => {
    const next = nextOpenBranch(data, rep, side, walked.moves, seen.current[side]);
    if (next) to(next.map((m) => m.uci));
    else setComplete(true);
  };

  const inTree = rep.sides[side].reach.has(key);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Build your lines</h1>
      <SideToggle label="Side" side={side} onChange={(s) => go(buildRoute(s, []))} />
      <div className="grid gap-6 md:grid-cols-[minmax(0,480px)_1fr]">
        <div className="space-y-3">
          <Board fen={key} orientation={side} lastMove={lastMove} />
          <div className="flex flex-wrap items-center gap-2" aria-label="The line so far">
            <button
              type="button"
              onClick={() => to(ucis.slice(0, -1))}
              disabled={ply === 0}
              className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100 disabled:opacity-50"
            >
              Back
            </button>
            {ply === 0 ? (
              <span className="text-sm text-stone-600">Starting position</span>
            ) : (
              <ol className="flex flex-wrap gap-1 font-mono text-sm" data-testid="builder-line">
                {walked.moves.map((m, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => to(ucis.slice(0, i + 1))}
                      className={`rounded px-1 ${i + 1 === ply ? 'bg-amber-200' : 'hover:bg-stone-100'}`}
                    >
                      {moveText(i, m.san)}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div className="space-y-3" data-testid="builder-position" data-key={key} data-turn={here.turn}>
          {here.turn === 'yours' ? (
            card ? (
              <div className="space-y-1">
                <p>
                  Your move here: <span className="font-semibold">{acceptedSans(card).join(', ')}</span>
                </p>
                <p className="text-sm text-stone-700">{reasonText(card.reason, data.meta, view.picks, MIN_GAMES)}</p>
                <p className="text-sm text-stone-700">Reached in {aboutOneIn(card.reach)} (from game data)</p>
              </div>
            ) : (
              <p>This position is not in your repertoire as {SIDE_NAME[side]}.</p>
            )
          ) : (
            !inTree && <p>This position is not in your repertoire as {SIDE_NAME[side]}.</p>
          )}

          {end && (
            <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3" data-testid="line-end">
              <p>{lineEndText(end)}</p>
              <button
                type="button"
                onClick={openBranch}
                className="rounded bg-amber-700 px-3 py-1 text-white hover:bg-amber-800"
              >
                Next open branch
              </button>
              {complete && <p>Every line of yours as {SIDE_NAME[side]} has been walked.</p>}
            </div>
          )}

          {flow.pending && (
            <div
              role="alertdialog"
              aria-label="Change your move?"
              data-testid="drop-warning"
              className="space-y-2 rounded border border-red-300 bg-red-50 p-3"
            >
              <p>{flow.pending.text}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => run(() => flow.confirm())}
                  disabled={saving}
                  className="rounded bg-red-700 px-3 py-1 text-white hover:bg-red-800 disabled:opacity-60"
                >
                  Change it
                </button>
                <button
                  type="button"
                  onClick={() => {
                    flow.cancel();
                    setTick((t) => t + 1);
                  }}
                  className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <h2 className="text-sm text-stone-600">{here.turn === 'yours' ? 'Your moves' : 'Their replies'}</h2>
          {here.moves.length === 0 ? (
            <p className="text-sm text-stone-700">{noMovesText(data.meta)}</p>
          ) : (
            <ol className="divide-y divide-stone-200" aria-label="Moves here">
              {here.moves.map((m) =>
                here.turn === 'yours' ? (
                  <YourMove
                    key={m.uci}
                    move={m}
                    total={here.games}
                    ply={ply}
                    first={accepted[0] === m.uci}
                    editable={card !== undefined && !saving && !flow.pending}
                    canRemove={accepted.length > 1}
                    onPlay={() => to([...ucis, m.uci])}
                    onMake={() => edit({ kind: 'make', uci: m.uci })}
                    onAlso={() => edit({ kind: 'add', uci: m.uci })}
                    onRemove={() => edit({ kind: 'remove', uci: m.uci })}
                  />
                ) : (
                  <Reply key={m.uci} move={m} total={here.games} ply={ply} onPlay={() => to([...ucis, m.uci])} />
                ),
              )}
            </ol>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              Could not save your move: {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

interface YourMoveProps {
  move: ViewMove;
  /** The in-band games of all moves from the position (`PositionView.games`). */
  total: number;
  ply: number;
  /** The accepted move the repertoire follows. */
  first: boolean;
  editable: boolean;
  canRemove: boolean;
  onPlay: () => void;
  onMake: () => void;
  onAlso: () => void;
  onRemove: () => void;
}

const ACTION = 'rounded border border-stone-300 px-2 py-0.5 text-sm hover:bg-stone-100 disabled:opacity-50';

/** A move at your turn: play it, make it your move, also accept it, or remove it (never the last one). */
function YourMove({ move, total, ply, first, editable, canRemove, onPlay, onMake, onAlso, onRemove }: YourMoveProps) {
  const name = moveText(ply, move.san);
  return (
    <li className="space-y-1 py-2" data-uci={move.uci} data-mine={move.mine}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onPlay} className="rounded px-1 font-mono font-semibold hover:bg-stone-100">
          {name}
        </button>
        {move.mine && (
          <span className="rounded bg-amber-100 px-2 text-sm text-amber-900">{first ? 'Your move' : 'Also accepted'}</span>
        )}
        {editable && !first && (
          <button type="button" onClick={onMake} aria-label={`Make ${name} my move`} className={ACTION}>
            Make this my move
          </button>
        )}
        {editable && !move.mine && (
          <button type="button" onClick={onAlso} aria-label={`Also accept ${name}`} className={ACTION}>
            Also accept
          </button>
        )}
        {editable && move.mine && canRemove && (
          <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className={ACTION}>
            Remove
          </button>
        )}
      </div>
      <p className="text-sm text-stone-700">{yourMoveText(move, total)}</p>
    </li>
  );
}

interface ReplyProps {
  move: ViewMove;
  /** The in-band games of all moves from the position (`PositionView.games`). */
  total: number;
  ply: number;
  onPlay: () => void;
}

/** An opponent reply: followed when its position is in your repertoire, else greyed and not clickable. */
function Reply({ move, total, ply, onPlay }: ReplyProps) {
  return (
    <li className={`space-y-1 py-2 ${move.inTree ? '' : 'text-stone-400'}`} data-uci={move.uci} data-in-tree={move.inTree}>
      <button
        type="button"
        onClick={onPlay}
        disabled={!move.inTree}
        className="rounded px-1 font-mono font-semibold enabled:hover:bg-stone-100"
      >
        {moveText(ply, move.san)}
      </button>
      <p className={`text-sm ${move.inTree ? 'text-stone-700' : ''}`}>{replyText(move, total)}</p>
    </li>
  );
}
