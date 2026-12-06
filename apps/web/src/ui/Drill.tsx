import type { LogEntry, OpeningData, PositionKey } from '@opening-trainer/core';
import type { Dests, Key } from '@lichess-org/chessground/types';
import { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dayStartOffset, now } from '../clock';
import { DrillWriter } from '../data/drill-writer';
import type { EcoData } from '../data/eco';
import { keepStorage } from '../data/keep-storage';
import { useRepertoire, type RepertoireView } from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import { DrillSession, revealText, type DrillView, type Write } from '../drill';
import { EvaluationChecks } from '../evaluation-checks';
import { evaluator } from '../services/evals';
import { Board } from './Board';
import { errorMessage } from './error-message';
import { Summary } from './Summary';
import { MissesPanel, useWikibooksIndex, WikibooksPanel } from './WikibooksPanel';

interface DrillProps {
  data: OpeningData;
  eco: EcoData;
}

/** A drill session (DIRECTIVES.md §5.1–5.3), built from the repertoire and the log as they are when it starts. */
export function Drill({ data, eco }: DrillProps) {
  const view = useRepertoire(data, eco.graph);
  const log = useReviewLog(false);
  if (!view || !log) return <p>Loading your session…</p>;
  return <DrillScreen view={view} log={log} />;
}

interface DrillScreenProps {
  view: RepertoireView;
  log: LogEntry[];
}

/** The position's legal moves for chessground (castling also by moving the king onto the rook). */
function legalDests(fen: PositionKey): Dests {
  const setup = parseFen(fen);
  const pos = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
  return pos?.isOk ? (chessgroundDests(pos.value) as Dests) : new Map();
}

/** The UCI of a board move; a pawn reaching the last rank becomes a queen. */
function uciOf(fen: PositionKey, orig: Key, dest: Key): string {
  const setup = parseFen(fen);
  const from = parseSquare(orig);
  const piece = setup.isOk && from !== undefined ? setup.value.board.get(from) : undefined;
  const promotes = piece?.role === 'pawn' && (dest[1] === '8' || dest[1] === '1');
  return `${orig}${dest}${promotes ? 'q' : ''}`;
}

function DrillScreen({ view, log }: DrillScreenProps) {
  const [session] = useState(
    () =>
      new DrillSession(
        {
          data: view.data,
          rep: view.rep,
          lessons: view.lessons,
          picks: view.picks,
          accepted: view.accepted,
          settings: view.settings,
          log,
          dayStartOffset: dayStartOffset(),
          cached: (key) => evaluator().cached(key),
        },
        now(),
      ),
  );
  const [, setTick] = useState(0);
  const [saveError, setSaveError] = useState<string>();
  // The first failed write stops the session: the stored log no longer matches it.
  const onError = useRef((_: unknown) => {});
  onError.current = (error: unknown) => {
    session.stop();
    // The message is followed by ". Reload to continue.": drop its own final period.
    setSaveError(errorMessage(error).replace(/\.$/, ''));
  };
  const [writer] = useState(() => new DrillWriter((error) => onError.current(error)));

  /** Runs a session call, then queues its writes, performed in order one after the other. */
  const run = useRef((_: () => Write[]) => {});
  run.current = (call: () => Write[]) => {
    const writes = call();
    setTick((t) => t + 1);
    writer.push(writes);
    checks.start();
  };

  /**
   * A move waiting for evaluations (bundle, cloud, Stockfish), at most `CHECK_TIMEOUT_MS`. The
   * session drops a result for an older move or after it stopped; results after you left the
   * drill are dropped here. A throw while handing a result back stops the session like a failed
   * save.
   */
  const [checks] = useState(
    () =>
      new EvaluationChecks(
        session,
        view.data,
        { evaluator: evaluator(), now },
        (call) => run.current(call),
        (error) => onError.current(error),
      ),
  );
  useEffect(() => {
    checks.mount();
    return () => checks.unmount();
  }, [checks]);
  // A session has started: ask the browser to keep your data (once per page load, DIRECTIVES.md 1.16 §10).
  useEffect(() => keepStorage(), []);

  const wikiIndex = useWikibooksIndex();
  const v = session.view;
  const board = v.board;
  const dests = useMemo(() => legalDests(board.fen), [board.fen]);
  const stopped = v.status === 'error';

  if (v.status === 'finished' && v.summary) return <Summary summary={v.summary} />;

  const boardProps = {
    fen: board.fen,
    orientation: board.orientation,
    lastMove: board.lastMove as [Key, Key] | undefined,
    arrow: board.arrow as [Key, Key] | undefined,
  };
  return (
    <section className="grid gap-6 md:grid-cols-[minmax(0,480px)_1fr]">
      <div
        data-testid="board"
        data-orientation={board.orientation}
        role="group"
        aria-label={v.prompt ? 'Board, your move' : 'Board'}
      >
        {stopped ? (
          // A board made without `play` is view-only.
          <Board key="stopped" {...boardProps} />
        ) : (
          <Board
            key="playing"
            {...boardProps}
            version={board.version}
            play={{
              color: v.prompt ? board.orientation : undefined,
              dests,
              onMove: (orig, dest) => run.current(() => session.move(uciOf(board.fen, orig, dest), now())),
            }}
          />
        )}
      </div>
      <div className="space-y-4">
        <div className="space-y-4" aria-live="polite">
          {stopped ? (
            <p role="alert" className="text-red-700">
              Could not save your answer: {saveError ?? 'unknown error'}. Reload to continue.
            </p>
          ) : (
            <>
              <p className="text-sm text-stone-600">{v.left} left</p>
              <Panel
                view={v}
                onSlip={(slip) => run.current(() => session.answer(slip, now()))}
                onContinue={() => run.current(() => session.continue(now()))}
              />
            </>
          )}
        </div>
        {/* Outside the live region: an excerpt is too long to announce on every move. Lessons
            only; a review's misses once its item has ended (DIRECTIVES.md 1.10 §5.3, 1.12 §6). */}
        {!stopped && v.explain && <WikibooksPanel data={view.data} index={wikiIndex} path={v.explain.path} />}
        {v.misses && <MissesPanel data={view.data} index={wikiIndex} misses={v.misses} />}
        {v.status === 'misses' && (
          <button
            type="button"
            onClick={() => run.current(() => session.continue(now()))}
            className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800"
          >
            Continue
          </button>
        )}
      </div>
    </section>
  );
}

interface PanelProps {
  view: DrillView;
  onSlip: (slip: boolean) => void;
  onContinue: () => void;
}

/** The prompt, the reason panel of an introduction, and the feedback after a move. */
function Panel({ view, onSlip, onContinue }: PanelProps) {
  const { prompt, info, slip, reveal, order, lineEnds } = view;
  return (
    <>
      {prompt && (
        <div
          data-testid="prompt"
          data-key={prompt.key}
          data-mode={prompt.mode}
          data-seq={prompt.seq}
          data-uci={prompt.show?.uci}
          className="space-y-1"
        >
          {prompt.show ? (
            <p className="text-lg font-medium">Play {prompt.show.text}</p>
          ) : (
            <p className="text-lg font-medium">{prompt.mode === 'follow-up' ? 'Your move: the one you skipped' : 'Your move'}</p>
          )}
          {!prompt.show && <p className="text-stone-700">{prompt.name}</p>}
        </div>
      )}
      {info && (
        <div className="space-y-1 rounded border border-stone-200 p-3 text-sm">
          <p className="font-medium">{info.lesson}</p>
          {info.reach && <p className="text-stone-700">{info.reach}</p>}
          <p className="text-stone-700">{info.reason}</p>
        </div>
      )}
      {order && order.length > 0 && (
        <ul className="space-y-1 text-sm text-stone-700">
          {order.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {slip && (
        <div className="space-y-2">
          <p>{slip.played} is not your move here.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => onSlip(true)} className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100">
              Slip — try again
            </button>
            <button type="button" onClick={() => onSlip(false)} className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100">
              Show my move
            </button>
          </div>
        </div>
      )}
      {view.checking && <p className="text-stone-600">Checking…</p>}
      {reveal && <p className="font-medium">{revealText(reveal)}</p>}
      {lineEnds && (
        <div className="space-y-2 rounded border border-stone-200 p-3">
          <p>{lineEnds.why}</p>
          {lineEnds.next && <p>{lineEnds.next}</p>}
          <button type="button" onClick={onContinue} className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800">
            Continue
          </button>
        </div>
      )}
    </>
  );
}
