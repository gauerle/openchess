import { gradeCorrect } from './grading';
import type { OpeningData, Side } from './opening-data';
import type { PositionKey } from './position-key';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { playFromKey } from './repertoire';
import { normaliseUci } from './uci';
import type { Grade, LogEntry } from './scheduler';

/**
 * How a step is run: `auto` plays itself, `check` is asked and logged only when missed, `due` is
 * asked and graded, `new` shows the move to play (an introduction, or in a `show` item an edited
 * learned card shown once).
 */
export type StepMode = 'auto' | 'check' | 'due' | 'new';

/** One ply of an item: the position `key`, the line's move there and, at your turn, your accepted moves. */
export interface ItemStep {
  key: PositionKey;
  /** The line's move (standard UCI); auto steps play it, `new` steps show it. */
  uci: string;
  san: string;
  /** Your turn. Steps at the opponent's turn always play themselves. */
  mine: boolean;
  mode: StepMode;
  /** Your accepted moves at `key` (standard UCI); any of them counts as correct. */
  accepted: string[];
}

/**
 * One line from the start, run step by step (DIRECTIVES §5.3). Kind `show`: a learned card whose
 * accepted move was edited, shown once with its new move (its `new` step logs flag `shown`, not
 * `introduced`; DIRECTIVES 1.16 §4.2).
 */
export interface Item {
  kind: 'review' | 'lesson-intro' | 'lesson-quiz' | 'retry' | 'learning' | 'show';
  side: Side;
  steps: ItemStep[];
  lessonId?: string;
}

/** What the caller does after a runner call, in order. */
export type Effect =
  /**
   * Put the board on the line's position `key`: you played an accepted move other than the
   * line's, and the line goes on from the line's move. Comes before the next `auto`.
   */
  | { kind: 'line'; key: PositionKey }
  /** Play this move on the board (an auto step, or the reply after a move order that does not matter). */
  | { kind: 'auto'; uci: string }
  /**
   * Wait for your move at `key`. Mode `follow-up`: the move you skipped, asked for off the line
   * after a move order that does not matter (DIRECTIVES 1.8 §5.1).
   */
  | { kind: 'prompt'; key: PositionKey; mode: StepMode | 'follow-up' }
  /** Introduction: the move to play (follows the `prompt` of a `new` step). */
  | { kind: 'show'; key: PositionKey; uci: string }
  /** Offer "Slip — try again" / "Show my move"; answer with `answerSlip`. */
  | { kind: 'ask-slip'; key: PositionKey; played: string }
  /** Show the accepted moves; the card goes on once one of them is played. */
  | { kind: 'reveal'; key: PositionKey; played: string; accepted: string[] }
  /** Append to the review log (through `appendEntry`). */
  | { kind: 'log'; entry: LogEntry }
  /** Retry this card later in the session, not recorded. */
  | { kind: 'retry-later'; key: PositionKey }
  /** The move-order facts for `played`, a sound move that is not accepted (DIRECTIVES §5.1). */
  | { kind: 'order'; key: PositionKey; played: string; matters: boolean; replies: OrderReply[] }
  | { kind: 'done' };

/** An opponent reply after your move, from game data. */
export interface OrderReply {
  uci: string;
  san: string;
  /** The reply's in-band games over all in-band games from the position, in [0, 1]. */
  share: number;
  /** The reply leads back to your line in this item (`rejoin` says how). */
  backInLine: boolean;
  /**
   * How it leads back: `direct` when the reply reaches a later step of yours; `follow-up` when
   * the move you skipped (the line's move at the current step), played after the reply, gives the
   * position after your move at a later step. Absent when the reply leaves the line.
   */
  rejoin?: 'direct' | 'follow-up';
}

/** Where the most played reply leads back to your line (DIRECTIVES 1.8 §5.1). */
export interface OrderHit {
  /** The most played reply (standard UCI), auto-played. */
  reply: string;
  /**
   * The later step of yours it rejoins: direct, the item goes on at this step; with a follow-up,
   * the item goes on after this step's move.
   */
  index: number;
  /** The move you skipped, asked for at `key` (the position after the reply, off the line). */
  followUp?: { key: PositionKey; uci: string };
}

/**
 * The move-order check for a move that is not accepted (DIRECTIVES 1.8 §5.1), worked out by the
 * caller before `playMove`: `sound` as the caller judged it, the replies most games first, and
 * `hit` when the most played reply leads back to the line.
 */
export interface OrderResult {
  sound: boolean;
  /** The position after the played move: look up its evaluation for `isSound`. */
  after: PositionKey;
  replies: OrderReply[];
  hit?: OrderHit;
}

/**
 * The replies in the bundle from the position after `played` at step `index` of `steps` (an
 * item's line), with their shares and whether each leads back to a later step of yours: directly,
 * or by the line's move at `index` played after it (a direct way back is taken first, then the
 * earliest step). `hit` when the most played reply leads back. No replies when the position
 * after the move is not in the data. `sound` is passed through. Throws a `RangeError` when the
 * move is not legal at the step.
 */
export function orderResult(
  data: OpeningData,
  steps: readonly ItemStep[],
  index: number,
  played: string,
  sound: boolean,
): OrderResult {
  const current = steps[index];
  if (current === undefined) throw new RangeError(`no step ${index} in the item`);
  const later = steps.flatMap((step, i) =>
    i > index && step.mine ? [{ index: i, key: step.key, after: playFromKey(step.key, step.uci)?.to }] : [],
  );
  const leadsBack = (to: PositionKey): { index: number; followUp?: { key: PositionKey; uci: string } } | undefined => {
    const direct = later.find((s) => s.key === to);
    if (direct) return { index: direct.index };
    const skipped = playFromKey(to, current.uci);
    const via = skipped && later.find((s) => s.after === skipped.to);
    return via ? { index: via.index, followUp: { key: to, uci: skipped.uci } } : undefined;
  };

  const after = playFromKey(current.key, played)?.to;
  if (after === undefined) throw new RangeError(`move ${played} is not legal at step ${index}`);
  const moves = data.positions.get(after)?.moves ?? [];
  const total = moves.reduce((sum, m) => sum + m.games, 0);
  const backs = moves.map((m) => leadsBack(m.to));
  const replies = moves.map((m, i): OrderReply => {
    const back = backs[i];
    const reply: OrderReply = { uci: m.uci, san: m.san, share: total > 0 ? m.games / total : 0, backInLine: back !== undefined };
    if (back) reply.rejoin = back.followUp ? 'follow-up' : 'direct';
    return reply;
  });
  const top = moves[0];
  const back = backs[0];
  return top && back ? { sound, after, replies, hit: { reply: top.uci, ...back } } : { sound, after, replies };
}

/** The runner's state between calls. Treat as opaque; every call returns a new one. */
export interface RunnerState {
  readonly item: Item;
  /** The step waiting for your move; `steps.length` once the item is done. */
  readonly index: number;
  /** When the current step was prompted (ms): thinking time is measured from here. */
  readonly promptAt: number;
  /** A card in this item was failed: later correct answers are Hard. */
  readonly missedInItem: boolean;
  /** When you said the current step's miss was a slip: the retry is Hard, a second miss Again. */
  readonly slipAt?: number;
  /** Waiting for `answerSlip` after `missed`, a move that is not accepted. */
  readonly awaitingAnswer: boolean;
  readonly missed?: string;
  /** The current step's answer was revealed: its accepted move is played to go on, not logged. */
  readonly revealed: boolean;
  /**
   * Set while the move you skipped at the current step is asked for at `key` (off the line):
   * playing `uci` there rejoins the line after step `rejoin`'s move.
   */
  readonly followUp?: { key: PositionKey; uci: string; rejoin: number };
}

interface Result {
  state: RunnerState;
  effects: Effect[];
}

function isAuto(step: ItemStep): boolean {
  return !step.mine || step.mode === 'auto';
}

/** Moves to step `index`: plays auto steps, then prompts the next step of yours, or ends the item. */
function enter(s: RunnerState, index: number, now: number, effects: Effect[]): Result {
  const steps = s.item.steps;
  let i = index;
  while (i < steps.length && isAuto(steps[i]!)) {
    effects.push({ kind: 'auto', uci: steps[i]!.uci });
    i++;
  }
  const state: RunnerState = { item: s.item, index: i, promptAt: now, missedInItem: s.missedInItem, awaitingAnswer: false, revealed: false };
  const step = steps[i];
  if (step === undefined) {
    effects.push({ kind: 'done' });
  } else {
    effects.push({ kind: 'prompt', key: step.key, mode: step.mode });
    if (step.mode === 'new') effects.push({ kind: 'show', key: step.key, uci: step.uci });
  }
  return { state, effects };
}

/** Adds a log entry for `step`, except in retry items, which are not recorded (DIRECTIVES §5.1). */
function log(
  s: RunnerState,
  step: ItemStep,
  move: string,
  grade: Grade | null,
  now: number,
  flags: string[],
  effects: Effect[],
): void {
  if (s.item.kind === 'retry') return;
  const assisted = grade === null;
  effects.push({ kind: 'log', entry: { v: 1, ts: now, cardKey: step.key, move, grade, assisted, flags, source: 'drill' } });
}

/** A failed card: Again (missed check cards too), the accepted moves shown, retried later in the session. */
function fail(s: RunnerState, step: ItemStep, played: string, now: number, flags: string[], effects: Effect[]): Result {
  log(s, step, played, 'again', now, flags, effects);
  effects.push(
    { kind: 'reveal', key: step.key, played, accepted: step.accepted },
    { kind: 'retry-later', key: step.key },
  );
  const { missed: _, ...rest } = s;
  return { state: { ...rest, missedInItem: true, awaitingAnswer: false, revealed: true }, effects };
}

/** `uci` in standard UCI at the position `key` (e1h1 becomes e1g1); `undefined` when it is not legal there. */
function standardAt(key: PositionKey, uci: string): string | undefined {
  const setup = parseFen(key);
  if (setup.isErr) return undefined;
  const pos = Chess.fromSetup(setup.value);
  return pos.isErr ? undefined : normaliseUci(pos.value, uci);
}

/**
 * The position waiting for your move and its prompt mode (the off-line position for a
 * follow-up); `undefined` once the item is done.
 */
export function currentPrompt(s: RunnerState): { key: PositionKey; mode: StepMode | 'follow-up' } | undefined {
  const step = s.item.steps[s.index];
  if (step === undefined) return undefined;
  return s.followUp ? { key: s.followUp.key, mode: 'follow-up' } : { key: step.key, mode: step.mode };
}

/** Starts an item at `now`: auto-plays the moves before the first step of yours and prompts it. */
export function startItem(item: Item, now: number): Result {
  return enter({ item, index: 0, promptAt: now, missedInItem: false, awaitingAnswer: false, revealed: false }, 0, now, []);
}

/**
 * Your move `played` at the current step, at `now`. It is read as standard UCI at the position
 * waiting for it (king-to-rook castling e1h1 becomes e1g1); a move not legal there is ignored.
 * When it is accepted but is not the line's move, a `line` effect puts the board back on the line.
 * `order` is the move-order check for a move that is not accepted (`orderResult`); it is used only
 * when `sound`, at a `due` or `check` step. When the order matters, the `order` effect is followed
 * by the slip offer, as after any move that is not accepted. A hit with a follow-up auto-plays the reply and asks for
 * the move you skipped (prompt mode `follow-up`, timed from that prompt): playing it grades the
 * current card by the usual rules with flag `order`; any other move is Again with flag `order`,
 * shows the skipped move, and the item goes on once it is played (not logged). Ignored (no
 * effects) while waiting for `answerSlip`, after the item is done, and for a move other than the
 * shown one at a `new` step or other than an accepted one after a reveal. Throws a `RangeError`
 * when `order.hit.index` is not a later step of yours.
 */
export function playMove(s: RunnerState, played: string, now: number, order?: OrderResult): Result {
  const step = s.item.steps[s.index];
  if (step === undefined || s.awaitingAnswer) return { state: s, effects: [] };
  const f = s.followUp;
  const uci = standardAt(f?.key ?? step.key, played);
  if (uci === undefined) return { state: s, effects: [] };
  const effects: Effect[] = [];
  /** On to the next step; another accepted move than the line's first puts the board back on the line. */
  const goOn = (): Result => {
    if (uci !== step.uci) {
      const key = s.item.steps[s.index + 1]?.key ?? playFromKey(step.key, step.uci)?.to;
      if (key !== undefined) effects.push({ kind: 'line', key });
    }
    return enter(s, s.index + 1, now, effects);
  };
  const slipFlags = s.slipAt === undefined ? [] : ['slip'];
  const logCorrect = (flags: string[]) => {
    if (step.mode !== 'due') return;
    const grade = gradeCorrect({
      seconds: (now - s.promptAt) / 1000,
      earlierMissInItem: s.missedInItem,
      afterSlip: s.slipAt !== undefined,
    });
    log(s, step, uci, grade, now, flags, effects);
  };
  if (f !== undefined) {
    // The move you skipped, off the line: it rejoins after step `rejoin`'s move. No slip offer.
    if (uci === f.uci) {
      if (!s.revealed) logCorrect([...slipFlags, 'order']);
      return enter(s, f.rejoin + 1, now, effects);
    }
    if (s.revealed) return { state: s, effects };
    log(s, step, uci, 'again', now, [...slipFlags, 'order'], effects);
    effects.push({ kind: 'reveal', key: f.key, played: uci, accepted: [f.uci] }, { kind: 'retry-later', key: step.key });
    return { state: { ...s, missedInItem: true, revealed: true }, effects };
  }
  if (s.revealed) return step.accepted.includes(uci) ? goOn() : { state: s, effects };
  if (step.mode === 'new') {
    if (uci !== step.uci) return { state: s, effects };
    log(s, step, uci, null, now, [s.item.kind === 'show' ? 'shown' : 'introduced'], effects);
    return enter(s, s.index + 1, now, effects);
  }
  if (step.accepted.includes(uci)) {
    logCorrect(slipFlags);
    return goOn();
  }
  if (order?.sound) {
    const { hit, replies } = order;
    if (hit) {
      const target = s.item.steps[hit.index];
      if (hit.index <= s.index || target === undefined || !target.mine) {
        throw new RangeError(`order hit index ${hit.index} is not a later step of yours in the item`);
      }
      if (hit.followUp) {
        effects.push(
          { kind: 'order', key: step.key, played: uci, matters: false, replies },
          { kind: 'auto', uci: hit.reply },
          { kind: 'prompt', key: hit.followUp.key, mode: 'follow-up' },
        );
        const followUp = { ...hit.followUp, rejoin: hit.index };
        return { state: { ...s, promptAt: now, followUp }, effects };
      }
      logCorrect([...slipFlags, 'order']);
      effects.push(
        { kind: 'order', key: step.key, played: uci, matters: false, replies },
        { kind: 'auto', uci: hit.reply },
      );
      return enter(s, hit.index, now, effects);
    }
    // The order matters: the facts first, then the slip offer before the answer (DIRECTIVES 1.8).
    effects.push({ kind: 'order', key: step.key, played: uci, matters: true, replies });
  }
  if (s.slipAt !== undefined) return fail(s, step, uci, now, slipFlags, effects);
  effects.push({ kind: 'ask-slip', key: step.key, played: uci });
  return { state: { ...s, awaitingAnswer: true, missed: uci }, effects };
}

/**
 * The prompt waiting for your move was shown at `now`, later than the call that made it (the
 * caller waited, e.g. for evaluations before `playMove`): its thinking time is measured from
 * `now`. The state is returned as it is while waiting for `answerSlip` and once the item is done.
 */
export function promptShown(s: RunnerState, now: number): RunnerState {
  if (s.awaitingAnswer || s.item.steps[s.index] === undefined) return s;
  return { ...s, promptAt: now };
}

/**
 * Your answer to `ask-slip` at `now`: `slip` (a misclick or lapse) prompts the card once more;
 * otherwise ("Show my move") the card fails.
 */
export function answerSlip(s: RunnerState, slip: boolean, now: number): Result {
  const step = s.item.steps[s.index];
  if (step === undefined || !s.awaitingAnswer || s.missed === undefined) return { state: s, effects: [] };
  if (slip) {
    const { missed: _, ...rest } = s;
    return {
      state: { ...rest, awaitingAnswer: false, slipAt: now, promptAt: now },
      effects: [{ kind: 'prompt', key: step.key, mode: step.mode }],
    };
  }
  return fail(s, step, s.missed, now, [], []);
}
