import { describe, expect, test } from 'vitest';
import fc from 'fast-check';
import { gradeCorrect, isSound, winPercent, type Evaluation, type Side } from '../src/index';

describe('gradeCorrect', () => {
  test('20 s or less, first try, is Good; over 20 s is Hard', () => {
    expect(gradeCorrect({ seconds: 20, earlierMissInItem: false, afterSlip: false })).toBe('good');
    expect(gradeCorrect({ seconds: 20.1, earlierMissInItem: false, afterSlip: false })).toBe('hard');
  });

  test('a miss earlier in the item or a slip retry makes a fast answer Hard', () => {
    expect(gradeCorrect({ seconds: 3, earlierMissInItem: true, afterSlip: false })).toBe('hard');
    expect(gradeCorrect({ seconds: 3, earlierMissInItem: false, afterSlip: true })).toBe('hard');
  });
});

describe('isSound', () => {
  test('within 4% win probability of the best, for the side that moved', () => {
    expect(isSound({ cp: 30, depth: 30 }, { cp: 25, depth: 30 }, 'black')).toBe(true);
    expect(isSound({ cp: 25, depth: 30 }, { cp: 120, depth: 30 }, 'black')).toBe(false);
    expect(isSound({ cp: 120, depth: 30 }, { cp: 25, depth: 30 }, 'white')).toBe(false);
    expect(isSound({ mate: 3, depth: 30 }, { cp: 900, depth: 30 }, 'white')).toBe(true);
    expect(isSound({ mate: 3, depth: 30 }, { cp: 200, depth: 30 }, 'white')).toBe(false);
  });

  const evaluation: fc.Arbitrary<Evaluation> = fc.oneof(
    fc.record({ cp: fc.integer({ min: -2000, max: 2000 }), depth: fc.constant(30) }),
    fc.record({ mate: fc.oneof(fc.integer({ min: -20, max: -1 }), fc.integer({ min: 1, max: 20 })), depth: fc.constant(30) }),
  );
  const side = fc.constantFrom<Side>('white', 'black');

  test('property: sound exactly when the win probability is at least the best minus 4', () => {
    fc.assert(
      fc.property(evaluation, evaluation, side, (best, played, mover) => {
        expect(isSound(best, played, mover)).toBe(winPercent(played, mover) >= winPercent(best, mover) - 4);
      }),
    );
  });

  test('property: the best move itself is always sound', () => {
    fc.assert(fc.property(evaluation, side, (best, mover) => isSound(best, best, mover)));
  });
});
