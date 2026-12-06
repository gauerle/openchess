import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import {
  answerSlip,
  playMove,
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

// The runner never reads keys or moves: placeholder strings stand in for them here.
const itemArb: fc.Arbitrary<Item> = fc
  .record({
    kind: fc.constantFrom<Item['kind']>('review', 'lesson-intro', 'lesson-quiz', 'retry', 'learning'),
    mine: fc.array(
      fc.record({ mode: fc.constantFrom<StepMode>('auto', 'check', 'due', 'new'), extra: fc.boolean() }),
      { minLength: 1, maxLength: 8 },
    ),
  })
  .map(({ kind, mine }) => {
    const steps: ItemStep[] = [];
    mine.forEach(({ mode, extra }, i) => {
      const uci = `m${i}`;
      steps.push({ key: `k${2 * i}` as PositionKey, uci, san: uci, mine: true, mode, accepted: extra ? [uci, `x${i}`] : [uci] });
      steps.push({ key: `k${2 * i + 1}` as PositionKey, uci: `r${i}`, san: `r${i}`, mine: false, mode: 'auto', accepted: [] });
    });
    return { kind, side: 'white', steps };
  });

type Action =
  | { kind: 'line' }
  | { kind: 'extra' }
  | { kind: 'other' }
  | { kind: 'slip'; slip: boolean }
  | { kind: 'order'; sound: boolean; hit: 'none' | 'direct' | 'follow-up'; pick: number };

// Order checks are weighted up (mostly sound, mostly with a follow-up) so runs reach the follow-up.
const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: fc.constant<Action>({ kind: 'line' }), weight: 3 },
  { arbitrary: fc.constant<Action>({ kind: 'extra' }), weight: 1 },
  { arbitrary: fc.constant<Action>({ kind: 'other' }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant('slip' as const), slip: fc.boolean() }), weight: 1 },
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

/** Runs the actions, returning every effect and the `now` of the call that emitted each log entry. */
function drive(item: Item, actions: readonly { action: Action; gap: number }[]) {
  let now = t0;
  const start = startItem(item, now);
  let state: RunnerState = start.state;
  const effects: Effect[] = [];
  const logged: { entry: LogEntry; now: number }[] = [];
  const collect = (next: { state: RunnerState; effects: Effect[] }) => {
    state = next.state;
    for (const e of next.effects) if (e.kind === 'log') logged.push({ entry: e.entry, now });
    effects.push(...next.effects);
  };
  collect(start);
  for (const { action, gap } of actions) {
    now += gap;
    const step = item.steps[state.index];
    switch (action.kind) {
      case 'line':
        collect(playMove(state, step?.uci ?? 'm0', now));
        break;
      case 'extra':
        collect(playMove(state, step?.accepted[1] ?? 'zz', now));
        break;
      case 'other':
        collect(playMove(state, 'zz', now));
        break;
      case 'slip':
        collect(answerSlip(state, action.slip, now));
        break;
      case 'order': {
        const later = item.steps.flatMap((st, index) => (index > state.index && st.mine ? [index] : []));
        const index = later[action.pick % Math.max(1, later.length)];
        let order: OrderResult = { sound: action.sound, replies: [] };
        if (action.hit === 'direct' && index !== undefined) order = { ...order, hit: { reply: 'r', index } };
        if (action.hit === 'follow-up' && index !== undefined && step) {
          order = { ...order, hit: { reply: 'r', index, followUp: { key: 'off' as PositionKey, uci: step.uci } } };
        }
        collect(playMove(state, 'zz', now, order));
        break;
      }
    }
  }
  return { effects, logged };
}

const runArb = fc.tuple(itemArb, fc.array(fc.record({ action: actionArb, gap: fc.integer({ min: 0, max: 60_000 }) }), { maxLength: 40 }));

describe('item runner properties', () => {
  test('the generators reach the follow-up prompt, its right move and a wrong one', () => {
    const seen = { prompt: 0, right: 0, wrong: 0 };
    fc.assert(
      fc.property(runArb, ([item, actions]) => {
        const { logged, effects } = drive(item, actions);
        if (effects.some((e) => e.kind === 'prompt' && e.mode === 'follow-up')) seen.prompt++;
        for (const { entry } of logged) {
          if (entry.flags.includes('order') && entry.grade === 'again') seen.wrong++;
          else if (entry.flags.includes('order')) seen.right++;
        }
      }),
    );
    expect(seen.prompt).toBeGreaterThan(0);
    expect(seen.right).toBeGreaterThan(0);
    expect(seen.wrong).toBeGreaterThan(0);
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
