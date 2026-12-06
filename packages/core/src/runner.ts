import { gradeCorrect } from './grading';
import type { OpeningData, Side } from './opening-data';
import type { PositionKey } from './position-key';
import { playFromKey } from './repertoire';
import type { Grade, LogEntry } from './scheduler';

/**
 * How a step is run: `auto` plays itself, `check` is asked and logged only when missed, `due` is
 * asked and graded, `new` shows the move to play (an introduction).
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

/** One line from the start, run step by step (DIRECTIVES §5.3). */
export interface Item {
  kind: 'review' | 'lesson-intro' | 'lesson-quiz' | 'retry' | 'learning';
  side: Side;
  steps: ItemStep[];
  lessonId?: string;
}

/** What the caller does after a runner call, in order. */
export type Effect =
  /** Play this move on the board (an auto step, or the reply after a move order that does not matter). */
  | { kind: 'auto'; uci: string }
  /** Wait for your move at `key`. */
  | { kind: 'prompt'; key: PositionKey; mode: StepMode }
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
  /** The reply reaches the position of a later step of yours in this item. */
  backInLine: boolean;
}

/**
 * The move-order check for a move that is not accepted (DIRECTIVES §5.1), worked out by the
 * caller before `playMove`: `sound` as the caller judged it, the replies most games first, and
 * `hit` when the most played reply reaches a later step of yours (`index` is that step).
 */
export interface OrderResult {
  sound: boolean;
  replies: OrderReply[];
  hit?: { reply: string; index: number };
}

/**
 * The replies in the bundle from the position after `played` at `from`, with their shares and
 * whether each reaches one of `laterSteps` (your later steps in the item); `hit` when the most
 * played one does (the first matching step). No replies when the move is illegal or the position
 * after it is not in the data. `sound` is passed through.
 */
export function orderResult(
  data: OpeningData,
  from: PositionKey,
  played: string,
  laterSteps: readonly { index: number; key: PositionKey }[],
  sound: boolean,
): OrderResult {
  const after = playFromKey(from, played)?.to;
  const moves = (after && data.positions.get(after)?.moves) || [];
  const total = moves.reduce((sum, m) => sum + m.games, 0);
  const stepAt = (key: PositionKey) => laterSteps.find((s) => s.key === key);
  const replies = moves.map((m) => ({
    uci: m.uci,
    san: m.san,
    share: total > 0 ? m.games / total : 0,
    backInLine: stepAt(m.to) !== undefined,
  }));
  const top = moves[0];
  const back = top && stepAt(top.to);
  return back ? { sound, replies, hit: { reply: top.uci, index: back.index } } : { sound, replies };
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

/** Starts an item at `now`: auto-plays the moves before the first step of yours and prompts it. */
export function startItem(item: Item, now: number): Result {
  return enter({ item, index: 0, promptAt: now, missedInItem: false, awaitingAnswer: false, revealed: false }, 0, now, []);
}

/**
 * Your move `uci` (standard UCI) at the current step, played at `now`. `order` is the move-order
 * check for a move that is not accepted (`orderResult`); it is used only when `sound`, at a `due`
 * or `check` step, before the slip offer. Ignored (no effects) while waiting for `answerSlip`,
 * after the item is done, and for a move other than the shown one at a `new` step or other than
 * an accepted one after a reveal. Throws a `RangeError` when `order.hit.index` is not a later
 * step of yours.
 */
export function playMove(s: RunnerState, uci: string, now: number, order?: OrderResult): Result {
  const step = s.item.steps[s.index];
  if (step === undefined || s.awaitingAnswer) return { state: s, effects: [] };
  const effects: Effect[] = [];
  if (s.revealed) return step.accepted.includes(uci) ? enter(s, s.index + 1, now, effects) : { state: s, effects };
  if (step.mode === 'new') {
    if (uci !== step.uci) return { state: s, effects };
    log(s, step, uci, null, now, ['introduced'], effects);
    return enter(s, s.index + 1, now, effects);
  }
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
  if (step.accepted.includes(uci)) {
    logCorrect(slipFlags);
    return enter(s, s.index + 1, now, effects);
  }
  if (order?.sound) {
    const { hit, replies } = order;
    if (hit) {
      const target = s.item.steps[hit.index];
      if (hit.index <= s.index || target === undefined || !target.mine) {
        throw new RangeError(`order hit index ${hit.index} is not a later step of yours in the item`);
      }
      logCorrect([...slipFlags, 'order']);
      effects.push(
        { kind: 'order', key: step.key, played: uci, matters: false, replies },
        { kind: 'auto', uci: hit.reply },
      );
      return enter(s, hit.index, now, effects);
    }
    effects.push({ kind: 'order', key: step.key, played: uci, matters: true, replies });
    return fail(s, step, uci, now, slipFlags, effects);
  }
  if (s.slipAt !== undefined) return fail(s, step, uci, now, slipFlags, effects);
  effects.push({ kind: 'ask-slip', key: step.key, played: uci });
  return { state: { ...s, awaitingAnswer: true, missed: uci }, effects };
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
