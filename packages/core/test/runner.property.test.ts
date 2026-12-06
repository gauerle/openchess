import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import { Chess } from 'chessops/chess';
import {
  answerSlip,
  currentPrompt,
  playMove,
  positionKey,
  standardUci,
  startItem,
  type Effect,
  type Item,
  type ItemStep,
  type LogEntry,
  type OrderResult,
  type PositionKey,
  type RunnerState,
  type StepMode,
} from '../src/index';
import { parseSanLenient } from '../src/replay';
import { legalMoves } from './arbitraries';

/** A fixed line of 8 White moves; at each White position, two legal pawn or knight moves that are not the line's. */
const LINE = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6', 'O-O', 'O-O', 'Re1', 'a6', 'a4', 'h6'];

interface Ply {
  key: PositionKey;
  uci: string;
  extra: string;
  other: string;
}

const plies: Ply[] = (() => {
  const pos = Chess.default();
  return LINE.map((san) => {
    const move = parseSanLenient(pos, san)!;
    const uci = standardUci(pos, move);
    const others = legalMoves(pos)
      .filter((m) => ['pawn', 'knight'].includes(pos.board.getRole(m.from)!))
      .map((m) => standardUci(pos, m))
      .filter((u) => u !== uci);
    const ply = { key: positionKey(pos), uci, extra: others[0]!, other: others[1]! };
    pos.play(move);
    return ply;
  });
})();

const itemArb: fc.Arbitrary<Item> = fc
  .record({
    kind: fc.constantFrom<Item['kind']>('review', 'lesson-intro', 'lesson-quiz', 'retry', 'learning'),
    mine: fc.array(
      fc.record({ mode: fc.constantFrom<StepMode>('auto', 'check', 'due', 'due', 'due', 'new'), extra: fc.boolean() }),
      { minLength: 1, maxLength: LINE.length / 2 },
    ),
  })
  .map(({ kind, mine }) => {
    const steps: ItemStep[] = [];
    mine.forEach(({ mode, extra }, i) => {
      const ours = plies[2 * i]!;
      const theirs = plies[2 * i + 1]!;
      steps.push({ key: ours.key, uci: ours.uci, san: ours.uci, mine: true, mode, accepted: extra ? [ours.uci, ours.extra] : [ours.uci] });
      steps.push({ key: theirs.key, uci: theirs.uci, san: theirs.uci, mine: false, mode: 'auto', accepted: [] });
    });
    return { kind, side: 'white', steps };
  });

type Action =
  | { kind: 'line' }
  | { kind: 'extra' }
  | { kind: 'other' }
  | { kind: 'slip'; slip: boolean }
  | { kind: 'order'; sound: boolean; hit: 'none' | 'direct' | 'follow-up'; pick: number };

// Weighted so that runs often reach slips, order hits and follow-ups.
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: fc.constant<Action>({ kind: 'line' }), weight: 6 },
  { arbitrary: fc.constant<Action>({ kind: 'extra' }), weight: 1 },
  { arbitrary: fc.constant<Action>({ kind: 'other' }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant('slip' as const), slip: fc.constantFrom(true, true, false) }), weight: 4 },
  {
    arbitrary: fc.record({
      kind: fc.constant('order' as const),
      sound: fc.constantFrom(true, true, true, false),
      hit: fc.constantFrom<'none' | 'direct' | 'follow-up'>('none', 'direct', 'follow-up', 'follow-up'),
      pick: fc.nat(),
    }),
    weight: 3,
  },
);

const t0 = Date.UTC(2026, 11, 6, 9, 0, 0);

/** A graded `due` entry with the grade the model expects from what happened before it. */
interface Graded {
  entry: LogEntry;
  expectGood: boolean;
  expectSlip: boolean;
}

/**
 * Runs the actions. Alongside, a model of §5.1 follows the prompts, slips and misses, to say what
 * grade each correct `due` answer should get.
 */
function drive(item: Item, actions: readonly { action: Action; gap: number }[]) {
  let now = t0;
  const effects: Effect[] = [];
  const logged: { entry: LogEntry; now: number }[] = [];
  const graded: Graded[] = [];
  const model = { promptAt: now, missed: false, slip: false };
  const followUps = { right: 0, wrong: 0 };
  let state: RunnerState | undefined;
  const collect = (next: { state: RunnerState; effects: Effect[] }, slipAnswer = false) => {
    const atFollowUp = state !== undefined && currentPrompt(state)?.mode === 'follow-up';
    state = next.state;
    for (const e of next.effects) {
      if (e.kind === 'log') {
        logged.push({ entry: e.entry, now });
        // Only due cards log Good or Hard.
        if (e.entry.grade === 'good' || e.entry.grade === 'hard') {
          graded.push({
            entry: e.entry,
            expectGood: !model.missed && !model.slip && now - model.promptAt <= 20_000,
            expectSlip: model.slip,
          });
        }
      }
      if (e.kind === 'reveal') model.missed = true;
      if (e.kind === 'prompt') {
        model.promptAt = now;
        if (e.mode !== 'follow-up') model.slip = false;
      }
    }
    if (slipAnswer && next.effects.some((e) => e.kind === 'prompt')) model.slip = true;
    if (atFollowUp && next.effects.length > 0) followUps[next.effects.some((e) => e.kind === 'reveal') ? 'wrong' : 'right']++;
    effects.push(...next.effects);
  };
  collect(startItem(item, now));
  for (const { action, gap } of actions) {
    now += gap;
    if (state === undefined) break;
    const step = item.steps[state.index];
    const ply = step && plies.find((p) => p.key === step.key);
    switch (action.kind) {
      case 'line':
        collect(playMove(state, step?.uci ?? 'e2e4', now));
        break;
      case 'extra':
        collect(playMove(state, ply?.extra ?? 'e2e4', now));
        break;
      case 'other':
        collect(playMove(state, ply?.other ?? 'e2e4', now));
        break;
      case 'slip':
        collect(answerSlip(state, action.slip, now), action.slip);
        break;
      case 'order': {
        if (!step || !ply) break;
        const current = state.index;
        const later = item.steps.flatMap((st, index) => (index > current && st.mine ? [index] : []));
        const index = later[action.pick % Math.max(1, later.length)];
        let order: OrderResult = { sound: action.sound, after: step.key, replies: [] };
        if (action.hit === 'direct' && index !== undefined) order = { ...order, hit: { reply: 'r', index } };
        // A stand-in follow-up at the step's own position, where the line's move is legal.
        if (action.hit === 'follow-up' && index !== undefined) {
          order = { ...order, hit: { reply: 'r', index, followUp: { key: step.key, uci: step.uci } } };
        }
        collect(playMove(state, ply.other, now, order));
        break;
      }
    }
  }
  return { effects, logged, graded, followUps };
}

const runArb = fc.tuple(
  itemArb,
  fc.array(fc.record({ action: actionArb, gap: fc.oneof(fc.integer({ min: 0, max: 20_000 }), fc.integer({ min: 0, max: 60_000 })) }), {
    minLength: 5,
    maxLength: 60,
  }),
);

describe('item runner properties', () => {
  test('the generators reach slip retries, order hits and both follow-up answers', () => {
    const seen = { slipRetry: 0, orderHit: 0, followUp: 0, followUpRight: 0, followUpWrong: 0 };
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        const { logged, effects, followUps } = drive(item, actions);
        if (effects.some((e) => e.kind === 'prompt' && e.mode === 'follow-up')) seen.followUp++;
        if (logged.some(({ entry }) => entry.grade === 'hard' && entry.flags.includes('slip'))) seen.slipRetry++;
        if (logged.some(({ entry }) => entry.flags.includes('order') && entry.grade !== 'again')) seen.orderHit++;
        if (followUps.right > 0) seen.followUpRight++;
        if (followUps.wrong > 0) seen.followUpWrong++;
      }),
    );
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(5);
  });

  test('property: no assisted entry carries a grade, and only introductions are assisted', () => {
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        for (const { entry } of drive(item, actions).logged) {
          expect(entry.assisted).toBe(entry.grade === null);
          if (entry.assisted) expect(entry.flags).toEqual(['introduced']);
        }
      }),
    );
  });

  test('property: one graded entry at most per card per item, and none in retry items', () => {
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        const { logged } = drive(item, actions);
        if (item.kind === 'retry') expect(logged).toEqual([]);
        const gradedKeys = logged.filter(({ entry }) => entry.grade !== null).map(({ entry }) => entry.cardKey);
        expect(new Set(gradedKeys).size).toBe(gradedKeys.length);
        const introduced = logged.filter(({ entry }) => entry.grade === null).map(({ entry }) => entry.cardKey);
        expect(new Set(introduced).size).toBe(introduced.length);
      }),
    );
  });

  test('property: entries match their step: due graded, check only Again, new only introduced, at the time of the call', () => {
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        for (const { entry, now } of drive(item, actions).logged) {
          const step = item.steps.find((st) => st.key === entry.cardKey);
          expect(step?.mine).toBe(true);
          expect(entry.ts).toBe(now);
          if (step!.mode === 'new') expect(entry.grade).toBeNull();
          if (step!.mode === 'check') expect(entry.grade).toBe('again');
          if (step!.mode === 'due') expect(entry.grade).not.toBeNull();
          expect(step!.mode).not.toBe('auto');
        }
      }),
    );
  });

  test('property: a correct due answer is Good exactly when it is the first try, with no earlier miss in the item, no slip, within 20 s', () => {
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        for (const { entry, expectGood, expectSlip } of drive(item, actions).graded) {
          expect(entry.grade).toBe(expectGood ? 'good' : 'hard');
          expect(entry.flags.includes('slip')).toBe(expectSlip);
        }
      }),
    );
  });

  test('property: nothing follows done', () => {
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        const { effects } = drive(item, actions);
        const done = effects.findIndex((e) => e.kind === 'done');
        if (done >= 0) expect(effects.length).toBe(done + 1);
      }),
    );
  });
});
