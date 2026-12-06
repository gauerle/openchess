import { describe, expect, test } from 'vitest';
import { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { fixtureData } from './opening-fixture';
import {
  answerSlip,
  currentPrompt,
  orderResult,
  playMove,
  positionKey,
  promptShown,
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

function keyAfter(sans: readonly string[]): PositionKey {
  const pos = Chess.default();
  for (const text of sans) pos.play(parseSanLenient(pos, text)!);
  return positionKey(pos);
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

  test('a show item (an edited learned card, DIRECTIVES 1.16) logs its shown move with the shown flag', () => {
    const steps = lineSteps('white', ['e4', 'e5', 'Nf3'], { 2: 'new' });
    const [first, reply, card] = steps as [ItemStep, ItemStep, ItemStep];
    const start = startItem({ kind: 'show', side: 'white', steps }, t0);
    expect(start.effects).toEqual([
      { kind: 'auto', uci: first.uci },
      { kind: 'auto', uci: reply.uci },
      { kind: 'prompt', key: card.key, mode: 'new' },
      { kind: 'show', key: card.key, uci: card.uci },
    ]);
    expect(playMove(start.state, 'b1c3', t0 + SECOND).effects).toEqual([]);
    const played = playMove(start.state, card.uci, t0 + 2 * SECOND);
    expect(played.effects).toEqual([
      {
        kind: 'log',
        entry: { v: 1, ts: t0 + 2 * SECOND, cardKey: card.key, move: card.uci, grade: null, assisted: true, flags: ['shown'], source: 'drill' },
      },
      { kind: 'done' },
    ]);
  });

  test('another accepted move resets the board to the line before the reply', () => {
    const steps = abc.map((st, i) => (i === 0 ? { ...st, accepted: ['e2e4', 'd2d4'] } : st));
    const start = startItem(review(steps), t0);
    const played = playMove(start.state, 'd2d4', t0 + 2 * SECOND);
    expect(played.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 2 * SECOND, A.key, 'd2d4', 'good') },
      { kind: 'line', key: oppA.key },
      { kind: 'auto', uci: oppA.uci },
      { kind: 'prompt', key: B.key, mode: 'check' },
    ]);
    // The line's own move needs no reset.
    expect(playMove(start.state, 'e2e4', t0 + 2 * SECOND).effects.some((e) => e.kind === 'line')).toBe(false);
  });

  test('another accepted move after a reveal also resets the board to the line', () => {
    const steps = abc.map((st, i) => (i === 0 ? { ...st, accepted: ['e2e4', 'd2d4'] } : st));
    const start = startItem(review(steps), t0);
    const miss = playMove(start.state, 'c2c4', t0 + SECOND);
    const show = answerSlip(miss.state, false, t0 + 2 * SECOND);
    expect(playMove(show.state, 'd2d4', t0 + 3 * SECOND).effects).toEqual([
      { kind: 'line', key: oppA.key },
      { kind: 'auto', uci: oppA.uci },
      { kind: 'prompt', key: B.key, mode: 'check' },
    ]);
  });

  test('a king-to-rook castling move is read as standard UCI', () => {
    const steps = lineSteps('white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O'], { 6: 'due' });
    const castle = steps[6]!;
    expect(castle.uci).toBe('e1g1');
    const start = startItem(review(steps), t0);
    const played = playMove(start.state, 'e1h1', t0 + 2 * SECOND);
    expect(played.effects).toEqual([{ kind: 'log', entry: graded(t0 + 2 * SECOND, castle.key, 'e1g1', 'good') }, { kind: 'done' }]);
  });

  test('a move that is not legal at the step is ignored', () => {
    const start = startItem(review(abc), t0);
    const played = playMove(start.state, 'e2e5', t0 + SECOND);
    expect(played.effects).toEqual([]);
    expect(played.state).toEqual(start.state);
  });

  test('currentPrompt gives the position and mode waiting for your move', () => {
    const start = startItem(review(abc), t0);
    expect(currentPrompt(start.state)).toEqual({ key: A.key, mode: 'due' });
    const end = run(start.state, [
      { uci: A.uci, at: t0 + SECOND },
      { uci: B.uci, at: t0 + 2 * SECOND },
      { uci: C.uci, at: t0 + 3 * SECOND },
    ]);
    expect(currentPrompt(end.state)).toBeUndefined();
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
const afterBd3 = ['e4', 'e5', 'Bd3'];

describe('orderResult', () => {
  test('orderResult lists replies by games with their shares and how each leads back', () => {
    const data = fixtureData([
      { line: afterBd3, san: 'Nc6', games: 30 },
      { line: afterBd3, san: 'Bd6', games: 60 },
      { line: afterBd3, san: 'Nf6', games: 10 },
    ]);
    expect(orderResult(data, order, 2, 'f1d3', true)).toEqual({
      sound: true,
      after: keyAfter(afterBd3),
      replies: [
        { uci: 'f8d6', san: 'Bd6', share: 0.6, backInLine: true, rejoin: 'direct' },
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
    expect(orderResult(data, order, 2, 'f1d3', true)).toEqual({
      sound: true,
      after: keyAfter(afterBd3),
      replies: [
        { uci: 'b8c6', san: 'Nc6', share: 0.6, backInLine: false },
        { uci: 'f8d6', san: 'Bd6', share: 0.4, backInLine: true, rejoin: 'direct' },
      ],
    });
  });

  test('a position after the move with no data has no replies', () => {
    const data = fixtureData([{ line: afterBd3, san: 'Nc6', games: 60 }]);
    expect(orderResult(data, order, 2, 'b1c3', false)).toEqual({ sound: false, after: keyAfter(['e4', 'e5', 'Nc3']), replies: [] });
  });

  test('shares are over the in-band moves from the position, not over every game that reached it', () => {
    const data = fixtureData([
      { line: ['e4', 'e5'], san: 'Bd3', games: 500 },
      { line: afterBd3, san: 'Bd6', games: 60 },
      { line: afterBd3, san: 'Nc6', games: 40 },
    ]);
    expect(data.positions.get(keyAfter(afterBd3))!.games).toBe(500);
    expect(orderResult(data, order, 2, 'f1d3', true).replies.map((r) => r.share)).toEqual([0.6, 0.4]);
  });

  test('an illegal played move is a RangeError', () => {
    const data = fixtureData([{ line: afterBd3, san: 'Nc6', games: 60 }]);
    expect(() => orderResult(data, order, 2, 'f1f5', true)).toThrow(RangeError);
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

  test('order does not matter, direct: the most played reply reaches a later step', () => {
    const start = startItem(item, t0);
    const result = orderResult(hitData, order, 2, 'f1d3', true);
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

  test('order matters: the most played reply leaves the line; the slip offer comes before the answer', () => {
    const start = startItem(item, t0);
    const result = orderResult(leaveData, order, 2, 'f1d3', true);
    expect(result.replies.map((r) => [r.san, r.backInLine])).toEqual([
      ['Nc6', false],
      ['Bd6', true],
    ]);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(played.effects).toEqual([
      { kind: 'order', key: oA.key, played: 'f1d3', matters: true, replies: result.replies },
      { kind: 'ask-slip', key: oA.key, played: 'f1d3' },
    ]);
    const declined = answerSlip(played.state, false, t0 + 6 * SECOND);
    expect(declined.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 6 * SECOND, oA.key, 'f1d3', 'again') },
      { kind: 'reveal', key: oA.key, played: 'f1d3', accepted: oA.accepted },
      { kind: 'retry-later', key: oA.key },
    ]);
    const rest = run(declined.state, [
      { uci: oA.uci, at: t0 + 6 * SECOND },
      { uci: oC.uci, at: t0 + 7 * SECOND },
      { uci: oD.uci, at: t0 + 8 * SECOND },
    ]);
    expect(logs(rest.effects).map((e) => [e.cardKey, e.grade])).toEqual([
      [oC.key, 'hard'],
      [oD.key, 'hard'],
    ]);
  });

  test('order matters: a slip gives the usual retry', () => {
    const start = startItem(item, t0);
    const result = orderResult(leaveData, order, 2, 'f1d3', true);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    const slip = answerSlip(played.state, true, t0 + 6 * SECOND);
    expect(slip.effects).toEqual([{ kind: 'prompt', key: oA.key, mode: 'due' }]);
    const retry = playMove(slip.state, oA.uci, t0 + 7 * SECOND);
    expect(logs(retry.effects)).toEqual([graded(t0 + 7 * SECOND, oA.key, oA.uci, 'hard', ['slip'])]);
  });

  test('order matters after a slip: the second miss is Again with the slip flag', () => {
    const start = startItem(item, t0);
    const miss = playMove(start.state, 'a2a3', t0 + SECOND);
    const slip = answerSlip(miss.state, true, t0 + 2 * SECOND);
    const result = orderResult(leaveData, order, 2, 'f1d3', true);
    const played = playMove(slip.state, 'f1d3', t0 + 3 * SECOND, result);
    expect(played.effects).toEqual([
      { kind: 'order', key: oA.key, played: 'f1d3', matters: true, replies: result.replies },
      { kind: 'log', entry: graded(t0 + 3 * SECOND, oA.key, 'f1d3', 'again', ['slip']) },
      { kind: 'reveal', key: oA.key, played: 'f1d3', accepted: oA.accepted },
      { kind: 'retry-later', key: oA.key },
    ]);
  });

  test('an order hit at or before the current step, or on an opponent step, is a RangeError', () => {
    const start = startItem(item, t0);
    const at = (index: number) => () =>
      playMove(start.state, 'f1d3', t0 + SECOND, { sound: true, after: oD.key, replies: [], hit: { reply: 'f8d6', index } });
    expect(at(2)).toThrow(RangeError);
    expect(at(1)).toThrow(RangeError);
    expect(at(5)).toThrow(RangeError);
    expect(at(order.length)).toThrow(RangeError);
  });

  test('an unsound other move gets no order check', () => {
    const start = startItem(item, t0);
    const result = orderResult(hitData, order, 2, 'f1d3', false);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(played.effects).toEqual([{ kind: 'ask-slip', key: oA.key, played: 'f1d3' }]);
  });

  test('a check card whose order does not matter logs nothing', () => {
    const steps = order.map((st, i) => (i === 2 ? { ...st, mode: 'check' as const } : st));
    const start = startItem({ kind: 'review', side: 'white', steps }, t0);
    const result = orderResult(hitData, order, 2, 'f1d3', true);
    const played = playMove(start.state, 'f1d3', t0 + 5 * SECOND, result);
    expect(logs(played.effects)).toEqual([]);
    expect(played.effects.at(-1)).toEqual({ kind: 'prompt', key: oD.key, mode: 'due' });
  });
});

// DIRECTIVES §5.1 example: line 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3; you play 2.Bc4, the most played
// reply is 2…Nc6, and 3.Nf3 there gives the line's position after 3.Bc4.
const example = lineSteps('white', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'], { 2: 'due', 4: 'due', 6: 'due' });
const [, , eNf3, , eBc4, eBc5, eC3] = example as [ItemStep, ItemStep, ItemStep, ItemStep, ItemStep, ItemStep, ItemStep];
const afterBc4 = ['e4', 'e5', 'Bc4'];
const exampleData = fixtureData([
  { line: afterBc4, san: 'Nc6', games: 61 },
  { line: afterBc4, san: 'Nf6', games: 39 },
]);
const offLine = keyAfter(['e4', 'e5', 'Bc4', 'Nc6']);

describe('move order: you play the skipped move', () => {
  const item: Item = { kind: 'review', side: 'white', steps: example };

  test('orderResult finds the follow-up: the skipped move after the most played reply rejoins the line', () => {
    expect(orderResult(exampleData, example, 2, 'f1c4', true)).toEqual({
      sound: true,
      after: keyAfter(afterBc4),
      replies: [
        { uci: 'b8c6', san: 'Nc6', share: 0.61, backInLine: true, rejoin: 'follow-up' },
        { uci: 'g8f6', san: 'Nf6', share: 0.39, backInLine: false },
      ],
      hit: { reply: 'b8c6', index: 4, followUp: { key: offLine, uci: eNf3.uci } },
    });
  });

  test('the skipped move played at the follow-up is the card\'s review, timed from the follow-up prompt', () => {
    const start = startItem(item, t0);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    const played = playMove(start.state, 'f1c4', t0 + 30 * SECOND, result);
    expect(played.effects).toEqual([
      { kind: 'order', key: eNf3.key, played: 'f1c4', matters: false, replies: result.replies },
      { kind: 'auto', uci: 'b8c6' },
      { kind: 'prompt', key: offLine, mode: 'follow-up' },
    ]);

    const followUp = playMove(played.state, eNf3.uci, t0 + 35 * SECOND);
    expect(followUp.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 35 * SECOND, eNf3.key, eNf3.uci, 'good', ['order']) },
      { kind: 'auto', uci: eBc5.uci },
      { kind: 'prompt', key: eC3.key, mode: 'due' },
    ]);
    // The 3.Bc4 card, covered on the way, is not graded; the next card is graded as usual.
    const last = playMove(followUp.state, eC3.uci, t0 + 38 * SECOND);
    expect(logs(last.effects)).toEqual([graded(t0 + 38 * SECOND, eC3.key, eC3.uci, 'good')]);
    expect(logs([...played.effects, ...followUp.effects, ...last.effects]).some((e) => e.cardKey === eBc4.key)).toBe(false);
  });

  test('currentPrompt gives the follow-up position', () => {
    const start = startItem(item, t0);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    const played = playMove(start.state, 'f1c4', t0 + SECOND, result);
    expect(currentPrompt(played.state)).toEqual({ key: offLine, mode: 'follow-up' });
  });

  test('a slow follow-up is Hard', () => {
    const start = startItem(item, t0);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    const played = playMove(start.state, 'f1c4', t0 + 2 * SECOND, result);
    const followUp = playMove(played.state, eNf3.uci, t0 + 30 * SECOND);
    expect(logs(followUp.effects)).toEqual([graded(t0 + 30 * SECOND, eNf3.key, eNf3.uci, 'hard', ['order'])]);
  });

  test('another move at the follow-up is Again for the card, shows the skipped move, then rejoins the line', () => {
    const start = startItem(item, t0);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    const played = playMove(start.state, 'f1c4', t0 + 2 * SECOND, result);

    const wrong = playMove(played.state, 'd2d3', t0 + 4 * SECOND);
    expect(wrong.effects).toEqual([
      { kind: 'log', entry: graded(t0 + 4 * SECOND, eNf3.key, 'd2d3', 'again', ['order']) },
      { kind: 'reveal', key: offLine, played: 'd2d3', accepted: [eNf3.uci] },
      { kind: 'retry-later', key: eNf3.key },
    ]);
    // No slip offer; after the reveal only the skipped move goes on, and it is not logged.
    expect(answerSlip(wrong.state, true, t0 + 5 * SECOND).effects).toEqual([]);
    expect(playMove(wrong.state, 'b1c3', t0 + 5 * SECOND).effects).toEqual([]);
    const rejoin = playMove(wrong.state, eNf3.uci, t0 + 6 * SECOND);
    expect(rejoin.effects).toEqual([
      { kind: 'auto', uci: eBc5.uci },
      { kind: 'prompt', key: eC3.key, mode: 'due' },
    ]);
    // The miss makes the next card Hard.
    const last = playMove(rejoin.state, eC3.uci, t0 + 8 * SECOND);
    expect(logs(last.effects)).toEqual([graded(t0 + 8 * SECOND, eC3.key, eC3.uci, 'hard')]);
  });

  test('a follow-up after a slip is Hard with the slip and order flags', () => {
    const start = startItem(item, t0);
    const miss = playMove(start.state, 'a2a3', t0 + SECOND);
    const slip = answerSlip(miss.state, true, t0 + 2 * SECOND);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    const played = playMove(slip.state, 'f1c4', t0 + 3 * SECOND, result);
    const followUp = playMove(played.state, eNf3.uci, t0 + 4 * SECOND);
    expect(logs(followUp.effects)).toEqual([graded(t0 + 4 * SECOND, eNf3.key, eNf3.uci, 'hard', ['slip', 'order'])]);
  });

  test('a prompt shown later than the move that led to it is timed from when it was shown', () => {
    const start = startItem(item, t0);
    const result = orderResult(exampleData, example, 2, 'f1c4', true);
    // The move at 2 s; the follow-up shown at 32 s (the caller waited for evaluations).
    const played = playMove(start.state, 'f1c4', t0 + 2 * SECOND, result);
    const shown = promptShown(played.state, t0 + 32 * SECOND);
    const followUp = playMove(shown, eNf3.uci, t0 + 40 * SECOND);
    expect(logs(followUp.effects)).toEqual([graded(t0 + 40 * SECOND, eNf3.key, eNf3.uci, 'good', ['order'])]);
  });

  test('promptShown leaves a state waiting for the slip answer, or a done item, as it is', () => {
    const start = startItem(item, t0);
    const miss = playMove(start.state, 'a2a3', t0 + SECOND);
    expect(promptShown(miss.state, t0 + 9 * SECOND)).toBe(miss.state);
    const done = run(startItem(review([A, oppA]), t0).state, [{ uci: A.uci, at: t0 + SECOND }]);
    expect(done.effects.at(-1)).toEqual({ kind: 'done' });
    expect(promptShown(done.state, t0 + 9 * SECOND)).toBe(done.state);
  });

  test('a check card logs nothing for a right follow-up and Again for a wrong one', () => {
    const steps = example.map((st, i) => (i === 2 ? { ...st, mode: 'check' as const } : st));
    const result = orderResult(exampleData, steps, 2, 'f1c4', true);
    const start = startItem({ kind: 'review', side: 'white', steps }, t0);
    const played = playMove(start.state, 'f1c4', t0 + SECOND, result);
    expect(logs(playMove(played.state, eNf3.uci, t0 + 2 * SECOND).effects)).toEqual([]);
    expect(logs(playMove(played.state, 'd2d3', t0 + 2 * SECOND).effects)).toEqual([
      graded(t0 + 2 * SECOND, eNf3.key, 'd2d3', 'again', ['order']),
    ]);
  });
});

