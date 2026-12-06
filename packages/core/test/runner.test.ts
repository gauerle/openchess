import { describe, expect, test } from 'vitest';
import { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { fixtureData } from './opening-fixture';
import {
  answerSlip,
  orderResult,
  playMove,
  positionKey,
  standardUci,
  startItem,
  type Effect,
  type Item,
  type ItemStep,
  type LogEntry,
  type PositionKey,
  type RunnerState,
  type Side,
  type StepMode,
} from '../src/index';
import { parseSanLenient } from '../src/replay';

const t0 = Date.UTC(2026, 11, 6, 9, 0, 0);
const SECOND = 1000;

/** Steps of a line from the start: `modes` gives the mode of a ply (default 'auto'). */
function lineSteps(side: Side, sans: readonly string[], modes: Readonly<Record<number, StepMode>>): ItemStep[] {
  const pos = Chess.default();
  return sans.map((text, ply) => {
    const move = parseSanLenient(pos, text);
    if (!move) throw new Error(`illegal move ${text} at ply ${ply}`);
    const key = positionKey(pos);
    const uci = standardUci(pos, move);
    const san = makeSan(pos, move);
    const mine = pos.turn === side;
    pos.play(move);
    return { key, uci, san, mine, mode: modes[ply] ?? 'auto', accepted: mine ? [uci] : [] };
  });
}

function logs(effects: readonly Effect[]): LogEntry[] {
  return effects.flatMap((e) => (e.kind === 'log' ? [e.entry] : []));
}

function graded(ts: number, cardKey: PositionKey, move: string, grade: LogEntry['grade'], flags: string[] = []): LogEntry {
  return { v: 1, ts, cardKey, move, grade, assisted: false, flags, source: 'drill' };
}

/** Plays moves in turn, each at its own time, collecting every effect. */
function run(state: RunnerState, moves: readonly { uci: string; at: number }[]): { state: RunnerState; effects: Effect[] } {
  const effects: Effect[] = [];
  for (const { uci, at } of moves) {
    const next = playMove(state, uci, at);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}

// White: 1.e4 e5 2.Nf3 Nc6 3.Bc4. A = 1.e4 (due), B = 2.Nf3 (check), C = 3.Bc4 (due).
const abc = lineSteps('white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], { 0: 'due', 2: 'check', 4: 'due' });
const [A, oppA, B, oppB, C] = abc as [ItemStep, ItemStep, ItemStep, ItemStep, ItemStep];
const review = (steps: ItemStep[]): Item => ({ kind: 'review', side: 'white', steps });

describe('item runner', () => {
  test('fast correct answers are Good and the check card logs nothing', () => {
    const start = startItem(review(abc), t0);
    expect(start.effects).toEqual([{ kind: 'prompt', key: A.key, mode: 'due' }]);

    const a = playMove(start.state, A.uci, t0 + 5 * SECOND);
    expect(a.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 5 * SECOND, A.key, A.uci, 'good') },
      { kind: 'auto', uci: oppA.uci },
      { kind: 'prompt', key: B.key, mode: 'check' },
    ]);
    const b = playMove(a.state, B.uci, t0 + 10 * SECOND);
    expect(b.effects).toEqual([
      { kind: 'auto', uci: oppB.uci },
      { kind: 'prompt', key: C.key, mode: 'due' },
    ]);
    const c = playMove(b.state, C.uci, t0 + 13 * SECOND);
    expect(c.effects).toEqual([{ kind: 'log', entry: graded(t0 + 13 * SECOND, C.key, C.uci, 'good') }, { kind: 'done' }]);
  });

  test('after a miss, later cards in the item are Hard', () => {
    const start = startItem(review(abc), t0);
    const miss = playMove(start.state, 'd2d4', t0 + 2 * SECOND);
    expect(miss.effects).toEqual([{ kind: 'ask-slip', key: A.key, played: 'd2d4' }]);

    const show = answerSlip(miss.state, false, t0 + 3 * SECOND);
    expect(show.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 3 * SECOND, A.key, 'd2d4', 'again') },
      { kind: 'reveal', key: A.key, played: 'd2d4', accepted: A.accepted },
      { kind: 'retry-later', key: A.key },
    ]);

    // After the reveal the accepted move is played to go on, and is not logged.
    const rest = run(show.state, [
      { uci: A.uci, at: t0 + 4 * SECOND },
      { uci: B.uci, at: t0 + 5 * SECOND },
      { uci: C.uci, at: t0 + 6 * SECOND },
    ]);
    expect(logs(rest.effects)).toEqual([graded(t0 + 6 * SECOND, C.key, C.uci, 'hard')]);
    expect(rest.effects.at(-1)).toEqual({ kind: 'done' });
  });

  test('a slip then a correct retry is Hard with the slip flag; later cards stay Good', () => {
    const start = startItem(review(abc), t0);
    const miss = playMove(start.state, 'd2d4', t0 + 2 * SECOND);
    const slip = answerSlip(miss.state, true, t0 + 3 * SECOND);
    expect(slip.effects).toEqual([{ kind: 'prompt', key: A.key, mode: 'due' }]);

    const rest = run(slip.state, [
      { uci: A.uci, at: t0 + 4 * SECOND },
      { uci: B.uci, at: t0 + 5 * SECOND },
      { uci: C.uci, at: t0 + 6 * SECOND },
    ]);
    expect(logs(rest.effects)).toEqual([
      graded(t0 + 4 * SECOND, A.key, A.uci, 'hard', ['slip']),
      graded(t0 + 6 * SECOND, C.key, C.uci, 'good'),
    ]);
  });

  test('a slip then a second miss is Again with the slip flag', () => {
    const start = startItem(review(abc), t0);
    const miss = playMove(start.state, 'd2d4', t0 + 2 * SECOND);
    const slip = answerSlip(miss.state, true, t0 + 3 * SECOND);
    const second = playMove(slip.state, 'c2c4', t0 + 4 * SECOND);
    expect(second.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 4 * SECOND, A.key, 'c2c4', 'again', ['slip']) },
      { kind: 'reveal', key: A.key, played: 'c2c4', accepted: A.accepted },
      { kind: 'retry-later', key: A.key },
    ]);
    // The second miss is a miss: a later card answered fast is Hard.
    const rest = run(second.state, [
      { uci: A.uci, at: t0 + 5 * SECOND },
      { uci: B.uci, at: t0 + 6 * SECOND },
      { uci: C.uci, at: t0 + 7 * SECOND },
    ]);
    expect(logs(rest.effects)).toEqual([graded(t0 + 7 * SECOND, C.key, C.uci, 'hard')]);
  });

  test('a missed check card is logged as Again', () => {
    const start = startItem(review(abc), t0);
    const atB = playMove(start.state, A.uci, t0 + 2 * SECOND);
    const miss = playMove(atB.state, 'b1c3', t0 + 4 * SECOND);
    expect(miss.effects).toEqual([{ kind: 'ask-slip', key: B.key, played: 'b1c3' }]);
    const show = answerSlip(miss.state, false, t0 + 5 * SECOND);
    expect(logs(show.effects)).toEqual([graded(t0 + 5 * SECOND, B.key, 'b1c3', 'again')]);
  });

  test('a check card after a slip logs nothing when the retry is correct', () => {
    const start = startItem(review(abc), t0);
    const atB = playMove(start.state, A.uci, t0 + 2 * SECOND);
    const miss = playMove(atB.state, 'b1c3', t0 + 4 * SECOND);
    const slip = answerSlip(miss.state, true, t0 + 5 * SECOND);
    const retry = playMove(slip.state, B.uci, t0 + 6 * SECOND);
    expect(logs(retry.effects)).toEqual([]);
    expect(retry.effects.at(-1)).toEqual({ kind: 'prompt', key: C.key, mode: 'due' });
  });

  test('an introduction logs only when the shown move is played', () => {
    const steps = lineSteps('white', ['e4', 'e5', 'Nf3'], { 0: 'new', 2: 'new' });
    const [first, reply, second] = steps as [ItemStep, ItemStep, ItemStep];
    const start = startItem({ kind: 'lesson-intro', side: 'white', steps, lessonId: 'L1' }, t0);
    expect(start.effects).toEqual([
      { kind: 'prompt', key: first.key, mode: 'new' },
      { kind: 'show', key: first.key, uci: first.uci },
    ]);

    const other = playMove(start.state, 'd2d4', t0 + SECOND);
    expect(other.effects).toEqual([]);
    expect(other.state).toEqual(start.state);

    const shown = playMove(other.state, first.uci, t0 + 2 * SECOND);
    const intro: LogEntry = {
      v: 1,
      ts: t0 + 2 * SECOND,
      cardKey: first.key,
      move: first.uci,
      grade: null,
      assisted: true,
      flags: ['introduced'],
      source: 'drill',
    };
    expect(shown.effects).toEqual([
      { kind: 'log', entry: intro },
      { kind: 'auto', uci: reply.uci },
      { kind: 'prompt', key: second.key, mode: 'new' },
      { kind: 'show', key: second.key, uci: second.uci },
    ]);
  });

  test('retry items log nothing', () => {
    const start = startItem({ kind: 'retry', side: 'white', steps: abc }, t0);
    const miss = playMove(start.state, 'd2d4', t0 + SECOND);
    const show = answerSlip(miss.state, false, t0 + 2 * SECOND);
    expect(show.effects).toEqual([
      { kind: 'reveal', key: A.key, played: 'd2d4', accepted: A.accepted },
      { kind: 'retry-later', key: A.key },
    ]);
    const rest = run(show.state, [
      { uci: A.uci, at: t0 + 3 * SECOND },
      { uci: B.uci, at: t0 + 4 * SECOND },
      { uci: C.uci, at: t0 + 5 * SECOND },
    ]);
    expect(logs(rest.effects)).toEqual([]);
    expect(rest.effects.at(-1)).toEqual({ kind: 'done' });
  });
});

// White: 1.e4 e5 2.Be2 Be7 3.Bd3 Bd6 4.Nf3. 2.Bd3 Bd6 gives the same key as 3.Bd3 Bd6 in the line.
const order = lineSteps('white', ['e4', 'e5', 'Be2', 'Be7', 'Bd3', 'Bd6', 'Nf3'], { 2: 'due', 4: 'due', 6: 'due' });
const [, , oA, , oC, , oD] = order as ItemStep[] as [ItemStep, ItemStep, ItemStep, ItemStep, ItemStep, ItemStep, ItemStep];
const laterSteps = [
  { index: 4, key: oC.key },
  { index: 6, key: oD.key },
];
const afterBd3 = ['e4', 'e5', 'Bd3'];

describe('orderResult', () => {
  test('orderResult lists replies by games with their shares and backInLine', () => {
    const data = fixtureData([
      { line: afterBd3, san: 'Nc6', games: 30 },
      { line: afterBd3, san: 'Bd6', games: 60 },
      { line: afterBd3, san: 'Nf6', games: 10 },
    ]);
    expect(orderResult(data, oA.key, 'f1d3', laterSteps, true)).toEqual({
      sound: true,
      replies: [
        { uci: 'f8d6', san: 'Bd6', share: 0.6, backInLine: true },
        { uci: 'b8c6', san: 'Nc6', share: 0.3, backInLine: false },
        { uci: 'g8f6', san: 'Nf6', share: 0.1, backInLine: false },
      ],
      hit: { reply: 'f8d6', index: 6 },
    });
  });

  test('no hit when the most played reply leaves the line', () => {
    const data = fixtureData([
      { line: afterBd3, san: 'Nc6', games: 60 },
      { line: afterBd3, san: 'Bd6', games: 40 },
    ]);
    expect(orderResult(data, oA.key, 'f1d3', laterSteps, true)).toEqual({
      sound: true,
      replies: [
        { uci: 'b8c6', san: 'Nc6', share: 0.6, backInLine: false },
        { uci: 'f8d6', san: 'Bd6', share: 0.4, backInLine: true },
      ],
    });
  });

  test('a position after the move with no data has no replies', () => {
    const data = fixtureData([{ line: afterBd3, san: 'Nc6', games: 60 }]);
    expect(orderResult(data, oA.key, 'b1c3', laterSteps, false)).toEqual({ sound: false, replies: [] });
  });
});

describe('item runner: move order', () => {
  const hitData = fixtureData([
    { line: afterBd3, san: 'Bd6', games: 60 },
    { line: afterBd3, san: 'Nc6', games: 40 },
  ]);
  const leaveData = fixtureData([
    { line: afterBd3, san: 'Nc6', games: 60 },
    { line: afterBd3, san: 'Bd6', games: 40 },
  ]);
  const item: Item = { kind: 'review', side: 'white', steps: order };

  test('order does not matter: the most played reply reaches a later step', () => {
    const start = startItem(item, t0);
    const result = orderResult(hitData, oA.key, 'f1d3', laterSteps, true);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(played.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 5 * SECOND, oA.key, 'f1d3', 'good', ['order']) },
      { kind: 'order', key: oA.key, played: 'f1d3', matters: false, replies: result.replies },
      { kind: 'auto', uci: 'f8d6' },
      { kind: 'prompt', key: oD.key, mode: 'due' },
    ]);
    // C, skipped on the way, is not logged; D is graded as usual.
    const atD = playMove(played.state, oD.uci, t0 + 8 * SECOND);
    expect(atD.effects).toEqual([{ kind: 'log', entry: graded(t0 + 8 * SECOND, oD.key, oD.uci, 'good') }, { kind: 'done' }]);
  });

  test('order matters: the most played reply leaves the line', () => {
    const start = startItem(item, t0);
    const result = orderResult(leaveData, oA.key, 'f1d3', laterSteps, true);
    expect(result.replies.map((r) => [r.san, r.backInLine])).toEqual([
      ['Nc6', false],
      ['Bd6', true],
    ]);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(played.effects).toEqual([
      { kind: 'order', key: oA.key, played: 'f1d3', matters: true, replies: result.replies },
      { kind: 'log', entry: graded(t0 + 5 * SECOND, oA.key, 'f1d3', 'again') },
      { kind: 'reveal', key: oA.key, played: 'f1d3', accepted: oA.accepted },
      { kind: 'retry-later', key: oA.key },
    ]);
    const rest = run(played.state, [
      { uci: oA.uci, at: t0 + 6 * SECOND },
      { uci: oC.uci, at: t0 + 7 * SECOND },
      { uci: oD.uci, at: t0 + 8 * SECOND },
    ]);
    expect(logs(rest.effects).map((e) => [e.cardKey, e.grade])).toEqual([
      [oC.key, 'hard'],
      [oD.key, 'hard'],
    ]);
  });

  test('an unsound other move gets no order check', () => {
    const start = startItem(item, t0);
    const result = orderResult(hitData, oA.key, 'f1d3', laterSteps, false);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(played.effects).toEqual([{ kind: 'ask-slip', key: oA.key, played: 'f1d3' }]);
  });

  test('a check card whose order does not matter logs nothing', () => {
    const steps = order.map((st, i) => (i === 2 ? { ...st, mode: 'check' as const } : st));
    const start = startItem({ kind: 'review', side: 'white', steps }, t0);
    const result = orderResult(hitData, oA.key, 'f1d3', laterSteps, true);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(logs(played.effects)).toEqual([]);
    expect(played.effects.at(-1)).toEqual({ kind: 'prompt', key: oD.key, mode: 'due' });
  });
});

