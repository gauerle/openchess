import {
  aboutOneIn,
  answerSlip,
  appendEntry,
  buildSession,
  coveredReplies,
  currentPrompt,
  endedLabel,
  formatEval,
  isDue,
  isSound,
  learningItems,
  lineEnd,
  lineEndText,
  localDayStart,
  nameLabel,
  orderResult,
  percent,
  playFromKey,
  playMove,
  positionKey,
  promptShown,
  reasonText,
  replay,
  retryItem,
  startItem,
  type Card,
  type CardState,
  type Effect,
  type Item,
  type Lesson,
  type LogEntry,
  type OpeningData,
  type OrderResult,
  type Pick,
  type PositionKey,
  type Repertoire,
  type RunnerState,
  type SessionSettings,
  type Side,
  type StepMode,
} from '@opening-trainer/core';
import { Chess } from 'chessops/chess';
import type { StoredAccepted } from './data/db';
import { MIN_GAMES, repertoireSettings, type Settings } from './data/settings';
import { knownEvaluation, type SourcedEvaluation } from './services/evals';

/*
 * The drill controller (breadboard N9): runs a session's items through core's runner, keeps the
 * card states equal to a replay of the log, and says what to write. Pure apart from the time,
 * which every call takes as `now`; the Drill screen performs the writes, in order.
 */

const START = positionKey(Chess.default());
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How far ahead `nextDueAt` looks: 2^16 local days, about 180 years. */
const MAX_DOUBLINGS = 16;
const FROM_GAME_DATA = '(from game data)';

/** The settings for core's scheduler and session builder, with this session's day-start offset. */
export function sessionSettings(settings: Settings, dayStartOffset: number): SessionSettings {
  return {
    newPerDay: settings.newPerDay,
    sessionSize: settings.sessionSize,
    retention: settings.retention,
    dayStartOffset,
  };
}

/**
 * Home's counts at `now`: cards of the repertoire due now, and the new cards a session started now
 * would introduce (DIRECTIVES.md 1.16): the `new` steps of `buildSession`'s lesson introductions,
 * whole lessons in order until the first that does not fit (1.9), within `newCardsLeft`. It can be
 * 0 while the day's limit is not used up.
 */
export function todayCounts(
  rep: Repertoire,
  lessons: readonly Lesson[],
  log: readonly LogEntry[],
  s: SessionSettings,
  now: number,
): { due: number; newLeft: number } {
  const states = replay(log, s);
  let due = 0;
  for (const key of rep.cards.keys()) {
    const state = states.get(key);
    if (state !== undefined && isDue(state, now, s)) due++;
  }
  const items = buildSession(rep, lessons, states, log, s, now, localDayStart(now, s.dayStartOffset));
  const newLeft = items
    .filter((item) => item.kind === 'lesson-intro')
    .reduce((n, item) => n + item.steps.filter((st) => st.mode === 'new').length, 0);
  return { due, newLeft };
}

/**
 * The first moment at or after `now` at which the card is due: `now` when it is due already; a
 * card in a learning step at its step's end; a card in review at the start of the first local day
 * by whose end its recall falls below the target (DIRECTIVES.md 1.7 §5.2). `undefined` when that
 * is more than about 180 years away.
 *
 * `isDue` only turns from false to true as time passes (a step ends; recall only falls), and it
 * changes only at the step's end or at the start of a local day. So the answer is the step's end
 * when the card is due then and no earlier day start is, else the first day start at which it is
 * due, found by doubling the number of days, then halving the interval.
 */
export function nextDueAt(state: CardState, now: number, s: SessionSettings): number | undefined {
  if (isDue(state, now, s)) return now;
  const first = localDayStart(now, s.dayStartOffset) + DAY;
  const dueOn = (k: number) => isDue(state, first + k * DAY, s);
  let day: number | undefined;
  // Not due on day `lo` (−1: none checked yet); doubling `hi` until it is due.
  let lo = -1;
  let hi = 0;
  while (hi < 2 ** MAX_DOUBLINGS && !dueOn(hi)) {
    lo = hi;
    hi = hi === 0 ? 1 : hi * 2;
  }
  if (dueOn(hi)) {
    // Due on day `hi`, not on day `lo`: halve the gap.
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (dueOn(mid)) hi = mid;
      else lo = mid;
    }
    day = first + hi * DAY;
  }
  const due = state.fsrs?.due.getTime();
  if (due !== undefined && due > now && (day === undefined || due < day) && isDue(state, due, s)) return due;
  return day;
}

/** "Next card due in 7 min" (minutes under an hour, hours under two days, then days); "now" when due. */
export function dueInText(ms: number): string {
  if (ms <= 0) return 'Next card due now';
  const minutes = Math.ceil(ms / MINUTE);
  if (minutes < 60) return `Next card due in ${minutes} min`;
  if (ms < 48 * HOUR) return `Next card due in ${Math.round(ms / HOUR)} h`;
  return `Next card due in ${Math.round(ms / DAY)} days`;
}

/** A move with its number: ply 0 is "1.e4", ply 1 "1…c5". */
export function moveText(ply: number, san: string): string {
  return `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}${san}`;
}

function squares(uci: string): [string, string] {
  return [uci.slice(0, 2), uci.slice(2, 4)];
}

export type Write =
  | { kind: 'log'; entry: LogEntry }
  | { kind: 'accepted'; key: PositionKey; moves: string[]; ts: number };

export interface DrillInput {
  data: OpeningData;
  rep: Repertoire;
  lessons: readonly Lesson[];
  picks: readonly Pick[];
  /** The stored accepted moves, with when each was stored (a learned card whose move changed is shown once, DIRECTIVES.md 1.16, 1.17). */
  accepted: ReadonlyMap<PositionKey, StoredAccepted>;
  settings: Settings;
  /** The review log as stored when the session starts. */
  log: readonly LogEntry[];
  /** `dayStartOffset()` read once for this session. */
  dayStartOffset: number;
  /** Evaluations the app already holds in memory (cloud or Stockfish), read at once. */
  cached?: (key: PositionKey) => SourcedEvaluation | undefined;
}

export interface BoardView {
  fen: PositionKey;
  orientation: Side;
  lastMove?: [string, string];
  /** The move to show with an arrow (an introduction, or a revealed answer). */
  arrow?: [string, string];
  /** Changes on every move you make, so a move that was not taken is undone on the board. */
  version: number;
}

export interface PromptView {
  /** Counts prompts in the session. */
  seq: number;
  key: PositionKey;
  mode: StepMode | 'follow-up';
  /** The card's label: the deepest ECO name before your move (DIRECTIVES.md 1.10 §5.3). */
  name: string;
  /** Introductions: the move to play, with its number. */
  show?: { uci: string; text: string };
}

/** The reason panel of an introduction. */
export interface NewInfo {
  lesson: string;
  reach: string;
  reason: string;
}

export interface Summary {
  /** Cards graded this session that were introduced before it. */
  reviewed: number;
  /** Cards introduced this session. */
  learned: number;
  /** Cards graded Again this session. */
  failed: number;
  nextDue?: string;
}

/**
 * A card missed in the item just ended (DIRECTIVES.md 1.12 §6): the position after your move and
 * the position after the move you played, each as the positions from the start to it, with a label.
 */
export interface MissView {
  yours: { text: string; path: PositionKey[] };
  played: { text: string; path: PositionKey[] };
}

export interface DrillView {
  /**
   * `misses`: the item has ended with misses, shown until `continue`. `error`: stopped after a
   * write failed (`stop`); it takes no more moves.
   */
  status: 'running' | 'line-ends' | 'misses' | 'finished' | 'error';
  board: BoardView;
  /** Waiting for your move on the board. */
  prompt?: PromptView;
  info?: NewInfo;
  /** Waiting for "Slip — try again" or "Show my move" after the move `played` (SAN). */
  slip?: { played: string };
  /** Waiting for the evaluations that judge your move (`evaluationRequest`): no prompt meanwhile. */
  checking?: true;
  /** The accepted moves (SAN) after a miss, and whether your move was sound (see `revealText`). */
  reveal?: Reveal;
  /** The move-order lines (DIRECTIVES.md §5.1), each ending "(from game data)". */
  order?: string[];
  /** Why a lesson's line ends, and the next lesson in order. */
  lineEnds?: { why: string; next?: string };
  /**
   * The position for the Wikibooks panel of a lesson, as the positions from the start to it: at an
   * introduction (and at the show step of an edited learned card, DIRECTIVES.md 1.16), the
   * position after the move shown; where a lesson's line ends, the position on the board (after
   * its last move). Never in a review (DIRECTIVES.md 1.10 §5.3, 1.12 §6).
   */
  explain?: { path: PositionKey[] };
  /** The item's misses, once it has ended (status `misses`) or the session stopped (`error`). */
  misses?: MissView[];
  /** Asked cards left in the session (learning-step cards still to come are not counted). */
  left: number;
  summary?: Summary;
}

/** The answer after a miss: the accepted moves (SAN), and whether the move you played was sound. */
export interface Reveal {
  moves: string[];
  sound: boolean;
}

/**
 * "OK — but your move here is X" after a sound move (a soft fail, DIRECTIVES.md §5.1), else
 * "Your move here is X", also when an evaluation was missing.
 */
export function revealText(reveal: Reveal): string {
  const moves = reveal.moves.join(' or ');
  return reveal.sound ? `OK — but your move here is ${moves}` : `Your move here is ${moves}`;
}

/**
 * The evaluations a move waits for: the position you moved from (its own evaluation is the one
 * after the engine's best move), the position after your move, and at a `due` or `check` prompt
 * the position after the line's move (for the move-order facts).
 */
export interface EvaluationRequest {
  id: number;
  keys: PositionKey[];
}

/** How the move-order facts name an evaluation's source (DIRECTIVES.md 1.11 §5.1). */
export function sourceLabel(e: SourcedEvaluation): string {
  switch (e.source) {
    case 'bundle':
      return FROM_GAME_DATA;
    case 'cloud':
      return '(Lichess cloud)';
    case 'stockfish':
      return '(Stockfish)';
    case 'position':
      return endedLabel(e.evaluation);
  }
}

/** A move that waits for its evaluations: `played` (standard UCI) from `key` at `at`. */
interface Check {
  id: number;
  played: string;
  at: number;
  keys: PositionKey[];
}

export class DrillSession {
  private readonly input: DrillInput;
  private readonly s: SessionSettings;
  private log: LogEntry[];
  private states: Map<PositionKey, CardState>;
  private readonly entries: LogEntry[] = [];
  private readonly items: Item[];
  private readonly retries: Item[] = [];
  /** Cards shown in this session after an edit: never asked in it (DIRECTIVES.md 1.17 §5). */
  private readonly shown = new Set<PositionKey>();
  /** Cards whose failed retry was queued again (at most once per session). */
  private readonly requeued = new Set<PositionKey>();
  private item?: Item;
  private runner?: RunnerState;
  private status: DrillView['status'] = 'running';
  private board: BoardView = { fen: START, orientation: 'white', version: 0 };
  private prompt?: PromptView;
  private info?: NewInfo;
  private reveal?: Reveal;
  private order?: string[];
  private checking?: Check;
  private checks = 0;
  /** Whether a move was sound, by `${key} ${uci}`: for the answer shown after it. */
  private readonly sound = new Map<string, boolean>();
  /** Evaluations that arrived for this session's moves (cloud or Stockfish). */
  private readonly evals = new Map<PositionKey, SourcedEvaluation>();
  private lineEnds?: { why: string; next?: string };
  private summary?: Summary;
  private seq = 0;
  /** The positions from the start to the one on the board (see `track`). */
  private path: PositionKey[] = [START];
  /** The cards missed (revealed) in the current item. */
  private misses: MissView[] = [];

  /** Builds the session at `now` (DIRECTIVES.md §5.3) and starts its first item. */
  constructor(input: DrillInput, now: number) {
    this.input = input;
    this.s = sessionSettings(input.settings, input.dayStartOffset);
    this.log = [...input.log];
    this.states = replay(this.log, this.s);
    const dayStart = localDayStart(now, this.s.dayStartOffset);
    // When each position's accepted moves were last stored: a learned card whose move changed after
    // its last log entry, by an edit or by removing the pick it came from, is shown once with its
    // new move (DIRECTIVES.md 1.16, 1.17 §4.2). An introduction stores the move it logs, so it
    // never shows a card by itself.
    const edits = new Map<PositionKey, number>();
    for (const [key, entry] of input.accepted) edits.set(key, entry.ts);
    this.items = buildSession(input.rep, input.lessons, this.states, this.log, this.s, now, dayStart, edits);
    // A card shown here is not asked again in this session, not even as a learning step (DIRECTIVES.md 1.17 §5).
    for (const item of this.items) if (item.kind === 'show') this.shown.add(item.steps.at(-1)!.key);
    this.nextItem(now, []);
  }

  get view(): DrillView {
    const r = this.runner;
    const waiting = this.status === 'running' && r !== undefined && !r.awaitingAnswer && !this.checking;
    const view: DrillView = { status: this.status, board: this.board, left: this.left() };
    if (waiting && this.prompt) view.prompt = this.prompt;
    if (this.status === 'running' && this.info) view.info = this.info;
    if (this.status === 'running' && this.checking) view.checking = true;
    if (this.status === 'running' && r?.awaitingAnswer && r.missed !== undefined) {
      const at = currentPrompt(r)?.key;
      view.slip = { played: (at && playFromKey(at, r.missed)?.san) ?? r.missed };
    }
    if (this.reveal) view.reveal = this.reveal;
    if (this.order) view.order = this.order;
    if (this.lineEnds) view.lineEnds = this.lineEnds;
    if (this.summary) view.summary = this.summary;
    const explain = this.explainPath();
    if (explain) view.explain = { path: explain };
    if ((this.status === 'misses' || this.status === 'error') && this.misses.length > 0) view.misses = [...this.misses];
    return view;
  }

  /**
   * The lesson position to explain (Wikibooks excerpt or game-data line): at an introduction, or
   * at the show step of an edited learned card (the lesson rule, DIRECTIVES.md 1.16), the
   * position after the move shown (learning 1…c5 shows the page after 1…c5); where a lesson's line
   * ends, the position on the board. Nothing at a `due`, `check` or `follow-up` prompt, answered or
   * not: an excerpt could name the answer or the moves of later cards in the item (DIRECTIVES.md
   * 1.10 §5.3, 1.12 §6); a review's misses are shown once the item has ended (`misses`).
   */
  private explainPath(): PositionKey[] | undefined {
    if (this.status === 'line-ends') return [...this.path];
    const r = this.runner;
    const prompt = r && currentPrompt(r);
    const show = this.prompt?.show;
    if (this.status !== 'running' || !prompt || prompt.mode !== 'new' || !show || this.checking) return undefined;
    const after = playFromKey(prompt.key, show.uci)?.to;
    return after === undefined ? undefined : [...this.path, after];
  }

  /** Records a miss at `key` (the board's position, last on `path`): your move `accepted`, the move `played`. */
  private recordMiss(key: PositionKey, accepted: string | undefined, played: string): void {
    const ply = this.path.length - 1;
    const yours = accepted === undefined ? undefined : playFromKey(key, accepted);
    const theirs = playFromKey(key, played);
    if (!yours || !theirs) return;
    this.misses.push({
      yours: { text: `Your move ${moveText(ply, yours.san)}`, path: [...this.path, yours.to] },
      played: { text: `You played ${moveText(ply, theirs.san)}`, path: [...this.path, theirs.to] },
    });
  }

  /**
   * Keeps `path` in step with the board after it moved to `fen`: back to `fen` when it is on the
   * path already (back on the card, a reveal), the item's line up to `fen` when it is on the line,
   * else one move on (your move, an auto-played reply off the line).
   */
  private track(fen: PositionKey): void {
    const at = this.path.lastIndexOf(fen);
    if (at >= 0) {
      this.path = this.path.slice(0, at + 1);
      return;
    }
    const steps = this.item?.steps ?? [];
    const onLine = steps.findIndex((st) => st.key === fen);
    this.path = onLine >= 0 ? steps.slice(0, onLine + 1).map((st) => st.key) : [...this.path, fen];
  }

  /**
   * The evaluations the move just played waits for, when one of them is neither in the bundle nor
   * in memory: evaluate the keys (bundle, cloud, Stockfish) and pass what arrives to `evaluated`
   * with this `id`.
   */
  get evaluationRequest(): EvaluationRequest | undefined {
    const c = this.checking;
    return this.status === 'running' && c ? { id: c.id, keys: [...c.keys] } : undefined;
  }

  /** The states after every entry so far (equal to a replay of the log). */
  get cardStates(): ReadonlyMap<PositionKey, CardState> {
    return this.states;
  }

  /**
   * Stops the session: a write failed, so the stored log no longer matches the session's states.
   * No more moves, answers or continues are taken.
   */
  stop(): void {
    this.status = 'error';
    delete this.prompt;
    delete this.info;
    delete this.checking;
  }

  /**
   * Your move on the board (UCI, either castling form). Returns what to write, in order. A move
   * that is not accepted is judged by evaluations first (soundness, DIRECTIVES.md §5.1): when the
   * bundle lacks one, the move waits (`checking`, `evaluationRequest`) and nothing is returned.
   */
  move(played: string, now: number): Write[] {
    const r = this.runner;
    const prompt = r && currentPrompt(r);
    if (this.status !== 'running' || !r || !prompt || r.awaitingAnswer || this.checking) return this.undo();
    const move = playFromKey(prompt.key, played);
    if (!move) return this.undo();
    if (!this.judged(r, move.uci)) return this.play(move.uci, now, now, false);
    const keys = [prompt.key, move.to];
    const step = r.item.steps[r.index];
    const lineAfter = prompt.mode !== 'follow-up' && step ? playFromKey(step.key, step.uci)?.to : undefined;
    if (lineAfter !== undefined) keys.push(lineAfter);
    if (keys.every((k) => this.known(k))) return this.play(move.uci, now, now, true);
    this.checking = { id: ++this.checks, played: move.uci, at: now, keys };
    this.clearFeedback();
    this.board = { ...this.board, fen: move.to, lastMove: squares(move.uci), version: this.board.version + 1 };
    delete this.board.arrow;
    this.track(move.to);
    return [];
  }

  /**
   * The evaluations that arrived for `evaluationRequest` number `id`, by key (a key left out or
   * `undefined` is missing), at `now`: the move waiting for them is played, graded at the time it
   * was made; the prompt after it is timed from `now`. Ignored for any other `id`, or once the
   * session has stopped.
   */
  evaluated(id: number, results: ReadonlyMap<PositionKey, SourcedEvaluation | undefined>, now: number): Write[] {
    const c = this.checking;
    if (this.status !== 'running' || !c || c.id !== id) return [];
    delete this.checking;
    for (const key of c.keys) {
      const e = results.get(key);
      if (e) this.evals.set(key, e);
    }
    return this.play(c.played, c.at, now, true);
  }

  /** The evaluation of `key` known now: the bundle's or a finished game's, one that arrived, or one in memory. */
  private known(key: PositionKey): SourcedEvaluation | undefined {
    const e = knownEvaluation(this.input.data, key) ?? this.evals.get(key) ?? this.input.cached?.(key);
    if (e) this.evals.set(key, e);
    return e;
  }

  /** Your answer to the slip offer: `true` for "Slip — try again", `false` for "Show my move". */
  answer(slip: boolean, now: number): Write[] {
    const r = this.runner;
    if (this.status !== 'running' || !r) return [];
    const result = answerSlip(r, slip, now);
    if (result.effects.length === 0) return [];
    // The move-order facts stay with the answer (DIRECTIVES.md §5.1: shown in both cases).
    delete this.reveal;
    this.runner = result.state;
    return this.apply(result.effects, now, r.index);
  }

  /** On from the "Line ends" panel, or from the item's misses, to the next item. */
  continue(now: number): Write[] {
    const writes: Write[] = [];
    if (this.status === 'misses') {
      this.status = 'running';
      this.misses = [];
      this.afterItem(now, writes);
      return writes;
    }
    if (this.status !== 'line-ends') return [];
    this.status = 'running';
    delete this.lineEnds;
    this.nextItem(now, writes);
    return writes;
  }

  private undo(): Write[] {
    this.board = { ...this.board, version: this.board.version + 1 };
    return [];
  }

  private clearFeedback(): void {
    delete this.reveal;
    delete this.order;
  }

  /**
   * Whether `played` (standard UCI) is a miss judged by evaluations: a move that is not accepted
   * at a `due` or `check` prompt (for the move-order check and the answer's wording), or another
   * move than the skipped one at a `follow-up` prompt (for the wording). Not after a reveal.
   */
  private judged(r: RunnerState, played: string): boolean {
    const step = r.item.steps[r.index];
    const prompt = currentPrompt(r);
    if (!step || !prompt || r.revealed || r.awaitingAnswer) return false;
    if (prompt.mode === 'follow-up') return played !== r.followUp?.uci;
    return (prompt.mode === 'due' || prompt.mode === 'check') && !step.accepted.includes(played);
  }

  /**
   * Plays `played` (standard UCI) at the current prompt, made at `at`, handled at `now`. A
   * `judged` move is sound when both evaluations are known and `isSound` holds (DIRECTIVES.md
   * §5.1); at a `due` or `check` prompt the move-order check goes with it.
   */
  private play(played: string, at: number, now: number, judged: boolean): Write[] {
    const r = this.runner;
    const prompt = r && currentPrompt(r);
    const move = prompt && playFromKey(prompt.key, played);
    if (!r || !prompt || !move) return this.undo();
    let order: OrderResult | undefined;
    if (judged) {
      const best = this.known(prompt.key)?.evaluation;
      const after = this.known(move.to)?.evaluation;
      const sound = best !== undefined && after !== undefined && isSound(best, after, r.item.side);
      this.sound.set(`${prompt.key} ${move.uci}`, sound);
      if (prompt.mode === 'due' || prompt.mode === 'check') {
        order = { ...orderResult(this.input.data, r.item.steps, r.index, move.uci, false), sound };
      }
    }
    const result = playMove(r, move.uci, at, order);
    // No effects: the move was not taken.
    if (result.effects.length === 0) return this.undo();
    this.clearFeedback();
    this.board = { ...this.board, fen: move.to, lastMove: squares(move.uci), version: this.board.version + 1 };
    delete this.board.arrow;
    this.track(move.to);
    const index = r.index;
    this.runner = at === now ? result.state : promptShown(result.state, now);
    return this.apply(result.effects, now, index);
  }

  /** Handles a runner call's effects in order; `index` is the step the call was made at. */
  private apply(effects: readonly Effect[], now: number, index: number): Write[] {
    const writes: Write[] = [];
    for (const effect of effects) this.effect(effect, now, index, writes);
    return writes;
  }

  private effect(effect: Effect, now: number, index: number, writes: Write[]): void {
    switch (effect.kind) {
      case 'auto': {
        const move = playFromKey(this.board.fen, effect.uci);
        if (!move) throw new Error(`the move ${effect.uci} does not play from the board`);
        this.board = { ...this.board, fen: move.to, lastMove: squares(move.uci) };
        delete this.board.arrow;
        this.track(move.to);
        return;
      }
      case 'line': {
        this.board = { ...this.board, fen: effect.key };
        delete this.board.arrow;
        delete this.board.lastMove;
        // The line's move at the step just answered leads here.
        const line = (this.item?.steps ?? []).slice(0, index + 1).map((st) => st.key);
        this.path = [...line, effect.key];
        return;
      }
      case 'prompt': {
        // Back on the card (after a slip): your missed move is no longer the last move.
        if (this.board.fen !== effect.key) {
          this.board = { ...this.board, fen: effect.key };
          delete this.board.lastMove;
          this.track(effect.key);
        }
        const step = this.runner?.item.steps[this.runner.index];
        const card = step && this.input.rep.cards.get(step.key);
        this.prompt = { seq: ++this.seq, key: effect.key, mode: effect.mode, name: nameLabel(card?.name ?? '') };
        delete this.info;
        return;
      }
      case 'show': {
        const at = this.item?.steps.findIndex((st) => st.key === effect.key) ?? -1;
        const move = playFromKey(effect.key, effect.uci);
        if (this.prompt && move) this.prompt = { ...this.prompt, show: { uci: move.uci, text: moveText(at, move.san) } };
        this.board = { ...this.board, arrow: squares(effect.uci) };
        this.info = this.newInfo(effect.key);
        return;
      }
      case 'ask-slip':
        // The board keeps your move until the answer.
        return;
      case 'reveal': {
        this.board = { ...this.board, fen: effect.key, arrow: squares(effect.accepted[0] ?? '') };
        delete this.board.lastMove;
        this.track(effect.key);
        this.recordMiss(effect.key, effect.accepted[0], effect.played);
        this.reveal = {
          moves: effect.accepted.map((uci) => playFromKey(effect.key, uci)?.san ?? uci),
          sound: this.sound.get(`${effect.key} ${effect.played}`) ?? false,
        };
        return;
      }
      case 'order':
        this.order = this.orderLines(effect, index);
        return;
      case 'log':
        this.record(effect.entry, writes);
        return;
      case 'retry-later':
        this.queueRetry(effect.key);
        return;
      case 'done':
        this.finishItem(now, writes);
        return;
    }
  }

  /** States first (`appendEntry`, equal to a full replay), then the writes: the entry, and an introduction's accepted moves. */
  private record(entry: LogEntry, writes: Write[]): void {
    this.states = appendEntry(this.states, this.log, entry, this.s);
    this.log.push(entry);
    this.entries.push(entry);
    writes.push({ kind: 'log', entry });
    if (entry.grade === null && entry.flags.includes('introduced')) {
      const step = this.item?.steps.find((st) => st.key === entry.cardKey);
      // A move you chose yourself (source `edited`) stays your choice.
      if (step && this.input.accepted.get(entry.cardKey)?.source !== 'edited') {
        writes.push({ kind: 'accepted', key: entry.cardKey, moves: [...step.accepted], ts: entry.ts });
      }
    }
  }

  /**
   * A failed card comes back after the session's items, not recorded. A card failed in a retry
   * item is queued again at most once per session, so a session can't loop.
   */
  private queueRetry(key: PositionKey): void {
    if (this.retries.some((item) => item.steps.at(-1)?.key === key)) return;
    if (this.item?.kind === 'retry') {
      if (this.requeued.has(key)) return;
      this.requeued.add(key);
    }
    const item = retryItem(this.input.rep, key);
    if (item) this.retries.push(item);
  }

  /** The item has ended: its misses first, if any, until `continue`. */
  private finishItem(now: number, writes: Write[]): void {
    if (this.misses.length > 0) {
      this.status = 'misses';
      delete this.prompt;
      delete this.info;
      return;
    }
    this.afterItem(now, writes);
  }

  /** After an item (and its misses): where a lesson's line ends, else the next item. */
  private afterItem(now: number, writes: Write[]): void {
    const ends = this.item?.kind === 'lesson-intro' ? this.lessonEnd(this.item) : undefined;
    if (ends) {
      this.status = 'line-ends';
      this.lineEnds = ends;
      delete this.prompt;
      delete this.info;
      return;
    }
    this.nextItem(now, writes);
  }

  /**
   * The next item: the session's items in order, then retries, then rounds of learning-step cards
   * due now (`learningItems`, called again after each round until none is due). Ends the session
   * when there is none.
   */
  private nextItem(now: number, writes: Write[]): void {
    let item = this.items.shift() ?? this.retries.shift();
    if (!item) {
      // Nothing is pending here (no items or retries left); only cards shown in this session are left out.
      this.items.push(...learningItems(this.input.rep, this.states, this.s, now, this.shown));
      item = this.items.shift();
    }
    delete this.prompt;
    delete this.info;
    if (!item) {
      this.finish(now);
      return;
    }
    this.item = item;
    this.board = { fen: START, orientation: item.side, version: this.board.version + 1 };
    this.path = [START];
    this.misses = [];
    const result = startItem(item, now);
    this.runner = result.state;
    for (const effect of result.effects) this.effect(effect, now, 0, writes);
  }

  private finish(now: number): void {
    this.status = 'finished';
    delete this.runner;
    const introduced = new Set(
      this.entries.filter((e) => e.grade === null && e.flags.includes('introduced')).map((e) => e.cardKey),
    );
    const graded = this.entries.filter((e) => e.grade !== null);
    let next: number | undefined;
    for (const key of this.input.rep.cards.keys()) {
      const state = this.states.get(key);
      const at = state && nextDueAt(state, now, this.s);
      if (at !== undefined && (next === undefined || at < next)) next = at;
    }
    this.summary = {
      reviewed: new Set(graded.filter((e) => !introduced.has(e.cardKey)).map((e) => e.cardKey)).size,
      learned: introduced.size,
      failed: new Set(graded.filter((e) => e.grade === 'again').map((e) => e.cardKey)).size,
      ...(next !== undefined ? { nextDue: dueInText(next - now) } : {}),
    };
  }

  private left(): number {
    if (this.status === 'finished' || this.status === 'error') return 0;
    const asked = (steps: Item['steps']) => steps.filter((st) => st.mine && st.mode !== 'auto').length;
    let n = 0;
    if (this.status === 'running' && this.item && this.runner) n += asked(this.item.steps.slice(this.runner.index));
    for (const item of [...this.items, ...this.retries]) n += asked(item.steps);
    return n;
  }

  private newInfo(key: PositionKey): NewInfo | undefined {
    const card = this.input.rep.cards.get(key);
    if (!card) return undefined;
    const lesson = this.input.lessons.find((l) => l.id === this.item?.lessonId);
    return {
      lesson: nameLabel(lesson?.name ?? card.name),
      reach: card.reach > 0 ? `Reached in ${aboutOneIn(card.reach)} ${FROM_GAME_DATA}` : '',
      reason: reasonText(card.reason, this.input.data.meta, this.input.picks, MIN_GAMES),
    };
  }

  /**
   * The move-order facts after `effect.played` (DIRECTIVES.md 1.11 §5.1): one line per reply at or
   * above your coverage goal (the replies the repertoire would follow, `coveredReplies`, with the
   * card's reach), most played first, with its share at your level and whether it leads back to
   * your line; then "{n} rarer replies" when there are others; then the engine evaluation of both
   * orders, each number naming its source, leaving out a position with no evaluation.
   */
  private orderLines(effect: Extract<Effect, { kind: 'order' }>, index: number): string[] {
    const step = this.item?.steps[index];
    if (!step) return [];
    const after = playFromKey(step.key, effect.played)?.to;
    const reach = this.input.rep.cards.get(step.key)?.reach ?? 0;
    const covered = after ? coveredReplies(this.input.data, after, reach, repertoireSettings(this.input.settings)) : new Set();
    const shown = effect.replies.filter((r) => covered.has(r.uci));
    const lines = shown.map(
      (r) =>
        `After ${moveText(index + 1, r.san)} (${percent(r.share)} at your level) ${
          r.backInLine ? 'you are back in your line' : 'the game leaves your line'
        } ${FROM_GAME_DATA}`,
    );
    const rarer = effect.replies.length - shown.length;
    if (rarer > 0) lines.push(`${rarer} rarer ${rarer === 1 ? 'reply' : 'replies'} ${FROM_GAME_DATA}`);
    const evals = [effect.played, step.uci].flatMap((uci) => {
      const move = playFromKey(step.key, uci);
      const e = move && this.known(move.to);
      return move && e ? [`${formatEval(e.evaluation)} after ${moveText(index, move.san)} ${sourceLabel(e)}`] : [];
    });
    if (evals.length > 0) lines.push(`Engine: ${evals.join(', ')}`);
    return lines;
  }

  /**
   * Where the lesson's line ends, when the intro item reached the lesson's last card
   * (`lesson.cards.at(-1)`; a cut lesson's item ends earlier) and the line stops there: the
   * advantage stop with the `practicalEstimate` numbers, checkmate, the repertoire depth, or no
   * reply above your goal. Undefined when the lesson ended at its length and the line goes on.
   */
  private lessonEnd(item: Item): { why: string; next?: string } | undefined {
    const lessons = this.input.lessons;
    const lesson = lessons.find((l) => l.id === item.lessonId);
    const last = lesson?.cards.at(-1);
    if (!lesson || !last || !item.steps.some((st) => st.key === last)) return undefined;
    const card = this.input.rep.cards.get(last);
    const why = card && this.stopText(card);
    if (!why) return undefined;
    const next = lessons.slice(lessons.indexOf(lesson) + 1).find((l) => l.cards.some((k) => !this.states.has(k)));
    return next ? { why, next: `Next lesson: ${nameLabel(next.name)}` } : { why };
  }

  /** The shared "Line ends: …" text (core `lineEnd`, `lineEndText`) for the position after the card's move. */
  private stopText(card: Card): string | undefined {
    const { data, rep, settings } = this.input;
    const to = playFromKey(card.key, card.accepted[0] ?? '')?.to;
    if (to === undefined) return undefined;
    const end = lineEnd(data, rep, card.side, to, repertoireSettings(settings));
    return end && lineEndText(end);
  }
}
