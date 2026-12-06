import { describe, expect, it } from 'vitest';
import {
  expectedScore,
  keyAfterMoves,
  practicalEstimate,
  practicalModelFor,
  PRACTICAL_800_999_RAPID,
  type Evaluation,
  type PositionKey,
  type RepertoireSettings,
  type Side,
} from '../src/index';
import { BAND_META, fixtureData, type FixtureEntry } from './opening-fixture';

function key(sans: string[]): PositionKey {
  const result = keyAfterMoves(sans);
  if (!result.ok) throw new Error(`illegal line ${sans.join(' ')}`);
  return result.value;
}

const model = PRACTICAL_800_999_RAPID;
const start = key([]);
const afterE4 = key(['e4']);

/** coverage 100, minGames 50, depth 12, advantage stop 60 unless a test sets them. */
const settings = (s: Partial<RepertoireSettings> = {}): RepertoireSettings => ({
  coverage: 100,
  minGames: 50,
  depth: 12,
  advantageStop: 60,
  ...s,
});

/**
 * The pinned curve written out: 1 / (1 + e^−(k × cp + b)), cp from the side to move's view,
 * clamped to ±1000; k by ply bucket (1–10, 11–20, 21–30, 31+), b by side to move.
 */
function curve(cpWhite: number, toMove: Side, ply: number): number {
  const cp = Math.max(-1000, Math.min(1000, cpWhite)) * (toMove === 'white' ? 1 : -1);
  const k = ply <= 10 ? 0.0026342 : ply <= 20 ? 0.00208056 : ply <= 30 ? 0.0021099 : 0.00225336;
  const b = toMove === 'white' ? -0.125568 : -0.0990949;
  return 1 / (1 + Math.exp(-(k * cp + b)));
}

const cp = (n: number): Evaluation => ({ cp: n, depth: 30 });

describe('the pinned practical model', () => {
  it('holds the values of run 47579777919 (spike report, Q6.1)', () => {
    expect(model).toMatchObject({
      band: '800-1000',
      timeControl: 'rapid',
      cpClamp: 1000,
      k: [0.0026342, 0.00208056, 0.0021099, 0.00225336],
      intercept: { white: -0.125568, black: -0.0990949 },
      m: 59.71,
    });
  });

  it('is chosen by the bundle band and time control, and no other', () => {
    expect(practicalModelFor(Object.fromEntries(BAND_META))).toBe(model);
    expect(practicalModelFor({})).toBeUndefined();
    expect(practicalModelFor({ rating_band: '800-1000', time_control: 'blitz' })).toBeUndefined();
    expect(practicalModelFor({ rating_band: '1000-1200', time_control: 'rapid' })).toBeUndefined();
  });
});

describe('expectedScore', () => {
  it('matches the pinned curve', () => {
    for (const ply of [1, 5, 10, 11, 20, 21, 25, 30, 31, 40, 45]) {
      for (const c of [-1000, -300, -100, 0, 100, 300, 1000]) {
        for (const side of ['white', 'black'] as const) {
          expect(expectedScore(model, cp(c), side, ply)).toBeCloseTo(curve(c, side, ply), 14);
        }
      }
    }
    // The side to move's intercept: at cp 0 White scores below Black (both below 0.5).
    expect(expectedScore(model, cp(0), 'white', 5)).toBeCloseTo(1 / (1 + Math.exp(0.125568)), 14);
    expect(expectedScore(model, cp(0), 'black', 5)).toBeCloseTo(1 / (1 + Math.exp(0.0990949)), 14);
    expect(expectedScore(model, cp(0), 'white', 5)).toBeLessThan(expectedScore(model, cp(0), 'black', 5));
    // Monotone in your evaluation, for both sides.
    for (const side of ['white', 'black'] as const) {
      const sign = side === 'white' ? 1 : -1;
      const scores = [0, 100, 300].map((c) => expectedScore(model, cp(sign * c), side, 25));
      expect(scores[0]!).toBeLessThan(scores[1]!);
      expect(scores[1]!).toBeLessThan(scores[2]!);
    }
  });

  it('clamps at 1000 cp and counts a mate as the clamp', () => {
    expect(expectedScore(model, cp(1500), 'white', 15)).toBe(expectedScore(model, cp(1000), 'white', 15));
    expect(expectedScore(model, cp(-4000), 'white', 15)).toBe(expectedScore(model, cp(-1000), 'white', 15));
    expect(expectedScore(model, { mate: 3, depth: 30 }, 'white', 15)).toBe(expectedScore(model, cp(1000), 'white', 15));
    expect(expectedScore(model, { mate: -2, depth: 30 }, 'white', 15)).toBe(expectedScore(model, cp(-1000), 'white', 15));
    expect(expectedScore(model, { mate: -2, depth: 30 }, 'black', 15)).toBe(expectedScore(model, cp(-1000), 'black', 15));
  });

  it('uses the 1–10 bucket at ply 0 and the 31–40 bucket past ply 40', () => {
    expect(expectedScore(model, cp(200), 'black', 0)).toBe(expectedScore(model, cp(200), 'black', 1));
    expect(expectedScore(model, cp(200), 'black', 45)).toBe(expectedScore(model, cp(200), 'black', 35));
  });

  it('agrees with the research code', () => {
    // Values from `predict('c_ply', raw, cp, stm_white, ply, pieces)` in
    // tools/pipeline/research/practical_eval.py, with raw = [0.26342, 0.208056, 0.21099, 0.225336,
    // -0.125568, -0.0990949] (k per pawn = k per cp × 100; then b_white, b_black). Its cp is from the
    // side to move's view (here converted from White's view), clamped to ±1000.
    const checked: [cpWhite: number, toMove: Side, ply: number, score: number][] = [
      [0, 'white', 5, 0.46864918238361014],
      [100, 'white', 5, 0.5344085279799313],
      [300, 'white', 5, 0.6603135922286776],
      [-100, 'black', 5, 0.5409890816953642],
      [300, 'black', 25, 0.3247417629869661],
      [300, 'white', 25, 0.6241972454227436],
      [1500, 'white', 15, 0.8759899491787508],
      [-200, 'black', 0, 0.6053350907838755],
      [-200, 'black', 45, 0.5869999692434905],
      [-50, 'white', 11, 0.44285182366945103],
      [-50, 'white', 10, 0.4360329534224542],
    ];
    for (const [c, side, ply, score] of checked) expect(expectedScore(model, cp(c), side, ply)).toBeCloseTo(score, 12);
  });
});

/** Opening data after 1.e4 (your move as White): 1.e4 itself, then the given replies and moves. */
function afterE4Data(e4Move: Partial<FixtureEntry>, rest: FixtureEntry[]) {
  return fixtureData([{ line: [], san: 'e4', games: 1000, ...e4Move }, ...rest], BAND_META);
}

describe('practicalEstimate', () => {
  it('averages the replies people play for the prior', () => {
    // After 1.e4: 1…e5 in 800 games (+100 cp after it), 1…c5 in 200 (−20 cp); ply 2, White to move.
    const data = afterE4Data({ white: 500, draws: 100, black: 400 }, [
      { line: ['e4'], san: 'e5', games: 800, cp: 100 },
      { line: ['e4'], san: 'c5', games: 200, cp: -20 },
    ]);
    const est = practicalEstimate(data, model, 'white', afterE4, 1, 1, settings());
    const prior = (800 * curve(100, 'white', 2) + 200 * curve(-20, 'white', 2)) / 1000;
    expect(est.priorFrom).toBe('replies');
    expect(est.prior).toBeCloseTo(prior, 14);
    expect(est.games).toBe(1000);
    expect(est.points).toBe(550);
    expect(est.expected).toBeCloseTo((59.71 * prior + 550) / (59.71 + 1000), 14);
    // 1…c5 leaves White below 0.5 and is covered (0.2 ≥ 1 in 100).
    expect(est.refutedBy).toEqual(['c7c5']);
    expect(est.stops).toBe(false);
  });

  it('lets the engine lead with few games and the games lead with many', () => {
    // The same replies (prior from +300 cp after 1…e5, the only reply, 1,000 games); your games
    // after 1.e4: 10 games won, or 1,000 games scoring 52%.
    const replies: FixtureEntry[] = [{ line: ['e4'], san: 'e5', games: 1000, cp: 300 }];
    const prior = curve(300, 'white', 2);
    const few = practicalEstimate(afterE4Data({ games: 10, white: 10 }, replies), model, 'white', afterE4, 1, 1, settings());
    const many = practicalEstimate(
      afterE4Data({ games: 1000, white: 500, draws: 40, black: 460 }, replies),
      model, 'white', afterE4, 1, 1, settings(),
    );
    expect(few.prior).toBeCloseTo(prior, 14);
    expect(many.prior).toBeCloseTo(prior, 14);
    expect(few.expected).toBeCloseTo((59.71 * prior + 10) / (59.71 + 10), 14);
    expect(many.expected).toBeCloseTo((59.71 * prior + 520) / (59.71 + 1000), 14);
    // Few games: nearer the prior than the games' 100%; many: nearer the games' 52% than the prior.
    expect(Math.abs(few.expected! - prior)).toBeLessThan(Math.abs(few.expected! - 1));
    expect(Math.abs(many.expected! - 0.52)).toBeLessThan(Math.abs(many.expected! - prior));
    expect(few.stops).toBe(true);
    expect(many.stops).toBe(false);
  });

  it('a covered refutation keeps the line going', () => {
    // 1…e5 (900 games, +300 cp) scores 0.66 for White; 1…c5 (100 games, −100 cp) leaves White below 0.5.
    const data = afterE4Data({ games: 100, white: 70, black: 30 }, [
      { line: ['e4'], san: 'e5', games: 900, cp: 300 },
      { line: ['e4'], san: 'c5', games: 100, cp: -100 },
    ]);
    expect(curve(-100, 'white', 2)).toBeLessThan(0.5);
    const est = practicalEstimate(data, model, 'white', afterE4, 1, 1, settings());
    const prior = (900 * curve(300, 'white', 2) + 100 * curve(-100, 'white', 2)) / 1000;
    expect(est.expected).toBeCloseTo((59.71 * prior + 70) / (59.71 + 100), 14);
    expect(est.expected!).toBeGreaterThanOrEqual(0.6);
    expect(est.refutedBy).toEqual(['c7c5']);
    expect(est.stops).toBe(false);
  });

  it('a covered reply without an evaluation keeps the line going', () => {
    const data = afterE4Data({ games: 100, white: 70, black: 30 }, [
      { line: ['e4'], san: 'e5', games: 900, cp: 300 },
      { line: ['e4'], san: 'c5', games: 100 },
    ]);
    const est = practicalEstimate(data, model, 'white', afterE4, 1, 1, settings());
    expect(est.prior).toBeCloseTo(curve(300, 'white', 2), 14);
    expect(est.refutedBy).toEqual(['c7c5']);
    expect(est.stops).toBe(false);
  });

  it('a rare refutation below the goal does not', () => {
    const data = afterE4Data({ games: 100, white: 70, black: 30 }, [
      { line: ['e4'], san: 'e5', games: 900, cp: 300 },
      { line: ['e4'], san: 'c5', games: 100, cp: -100 },
    ]);
    // 1…c5 is 0.1 of the replies: at coverage 5 (goal 0.2) it is below the goal from reach 1, and
    // at coverage 100 (goal 0.01) it is below from reach 0.05.
    for (const [coverage, reach] of [[5, 1], [100, 0.05]] as const) {
      const est = practicalEstimate(data, model, 'white', afterE4, 1, reach, settings({ coverage }));
      expect(est.refutedBy).toEqual([]);
      expect(est.stops).toBe(true);
    }
    // Exactly at the goal it is covered: 0.1 × 0.1 = 1 in 100.
    const at = practicalEstimate(data, model, 'white', afterE4, 1, 0.1, settings({ coverage: 100 }));
    expect(at.refutedBy).toEqual(['c7c5']);
  });

  it('falls back to the own evaluation when evaluated replies hold less than half the games', () => {
    // The position after 1.e4 is +50 cp (Black to move, ply 1).
    const ownPrior = 1 - curve(50, 'black', 1);
    const fewEvaluated = afterE4Data({ cp: 50, games: 40, white: 20, black: 20 }, [
      { line: ['e4'], san: 'e5', games: 400, cp: 300 },
      { line: ['e4'], san: 'c5', games: 600 },
    ]);
    const est = practicalEstimate(fewEvaluated, model, 'white', afterE4, 1, 1, settings({ coverage: 1 }));
    expect(est.priorFrom).toBe('own');
    expect(est.prior).toBeCloseTo(ownPrior, 14);
    expect(est.expected).toBeCloseTo((59.71 * ownPrior + 20) / (59.71 + 40), 14);

    // Exactly half the games evaluated: the replies give the prior.
    const half = afterE4Data({ cp: 50 }, [
      { line: ['e4'], san: 'e5', games: 500, cp: 300 },
      { line: ['e4'], san: 'c5', games: 500 },
    ]);
    const fromReplies = practicalEstimate(half, model, 'white', afterE4, 1, 1, settings());
    expect(fromReplies.priorFrom).toBe('replies');
    expect(fromReplies.prior).toBeCloseTo(curve(300, 'white', 2), 14);

    // Replies with fewer than minGames games in all: the own evaluation.
    const fewReplies = afterE4Data({ cp: 50 }, [{ line: ['e4'], san: 'e5', games: 49, cp: 300 }]);
    const own = practicalEstimate(fewReplies, model, 'white', afterE4, 1, 1, settings());
    expect(own.priorFrom).toBe('own');
    expect(own.prior).toBeCloseTo(ownPrior, 14);
    // Σ below minGames: no reply is covered.
    expect(own.refutedBy).toEqual([]);
  });

  it('measures the prior for your side', () => {
    // Black's move 1…e5 (ply 2, White to move): replies 2.Nf3 with −300 cp after it (ply 3, Black to move).
    const afterE5 = key(['e4', 'e5']);
    const black = (c: number) =>
      fixtureData(
        [
          { line: [], san: 'e4', games: 1000 },
          { line: ['e4'], san: 'e5', games: 600, black: 450, white: 150 },
          { line: ['e4', 'e5'], san: 'Nf3', games: 600, cp: c },
        ],
        BAND_META,
      );
    const good = practicalEstimate(black(-300), model, 'black', afterE5, 2, 1, settings());
    expect(good.prior).toBeCloseTo(curve(-300, 'black', 3), 14);
    expect(good.points).toBe(450);
    expect(good.expected).toBeCloseTo((59.71 * curve(-300, 'black', 3) + 450) / (59.71 + 600), 14);
    expect(good.stops).toBe(true);
    const bad = practicalEstimate(black(300), model, 'black', afterE5, 2, 1, settings());
    expect(bad.prior).toBeCloseTo(curve(300, 'black', 3), 14);
    expect(bad.refutedBy).toEqual(['g1f3']);
    expect(bad.stops).toBe(false);
  });

  it('no prior: no estimate and no stop, whatever the games', () => {
    for (const e4Move of [{ games: 30, white: 30 }, { games: 1000, white: 900, draws: 100 }]) {
      const data = afterE4Data(e4Move, [{ line: ['e4'], san: 'e5', games: 40 }]);
      expect(practicalEstimate(data, model, 'white', afterE4, 1, 1, settings({ advantageStop: 55 }))).toEqual({
        priorFrom: 'none',
        games: e4Move.games,
        points: e4Move.white + (e4Move.draws ?? 0) / 2,
        refutedBy: [],
        stops: false,
      });
    }
  });

  it('counts every bundle move into the position, whatever the move order', () => {
    // 1.d4 Nf6 2.c4 and 1.c4 Nf6 2.d4 reach one position after your second move.
    const data = fixtureData(
      [
        { line: [], san: 'd4', games: 1000 },
        { line: [], san: 'c4', games: 500 },
        { line: ['d4'], san: 'Nf6', games: 600 },
        { line: ['c4'], san: 'Nf6', games: 400 },
        { line: ['d4', 'Nf6'], san: 'c4', games: 600, white: 300, draws: 60, black: 240 },
        { line: ['c4', 'Nf6'], san: 'd4', games: 400, white: 250, draws: 20, black: 130 },
        { line: ['d4', 'Nf6', 'c4'], san: 'e6', games: 1000, cp: 100 },
      ],
      BAND_META,
    );
    const target = key(['d4', 'Nf6', 'c4']);
    expect(key(['c4', 'Nf6', 'd4'])).toBe(target);
    const prior = curve(100, 'white', 4);
    const est = practicalEstimate(data, model, 'white', target, 3, 0.6, settings());
    expect(est).toMatchObject({ priorFrom: 'replies', games: 1000, points: 330 + 260 });
    expect(est.expected).toBeCloseTo((59.71 * prior + 590) / (59.71 + 1000), 14);
    // For Black the same moves give Black's wins and half the draws.
    const forBlack = practicalEstimate(data, model, 'black', target, 3, 0.6, settings());
    expect(forBlack).toMatchObject({ games: 1000, points: 240 + 130 + 40 });
  });

  it('stops exactly at the advantage stop, not just below it', () => {
    // A stop setting whose hundredth is exactly the expected score.
    const replies: FixtureEntry[] = [{ line: ['e4'], san: 'e5', games: 1000, cp: 300 }];
    let found: { data: ReturnType<typeof afterE4Data>; at: number; expected: number } | undefined;
    for (let white = 60; white <= 100 && !found; white++) {
      const data = afterE4Data({ games: 100, white, black: 100 - white }, replies);
      const expected = practicalEstimate(data, model, 'white', afterE4, 1, 1, settings()).expected!;
      if ((expected * 100) / 100 === expected) found = { data, at: expected * 100, expected };
    }
    expect(found).toBeDefined();
    const { data, at, expected } = found!;
    expect(at / 100).toBe(expected);
    expect(practicalEstimate(data, model, 'white', afterE4, 1, 1, settings({ advantageStop: at })).stops).toBe(true);
    // The next setting above (one step of the last binary digit): the expected score is just below it.
    const above = at + at * Number.EPSILON;
    expect(above / 100).toBeGreaterThan(expected);
    expect(practicalEstimate(data, model, 'white', afterE4, 1, 1, settings({ advantageStop: above })).stops).toBe(false);
  });

  it('scores the replies at ply + 1 and the own evaluation at ply, across the ply 10 bucket edge', () => {
    // The position after your move is at ply 10 (+80 cp, Black to move); its replies' positions are
    // at ply 11 (+250 cp and +150 cp, White to move). The k for plies 1–10 and 11–20 differ.
    const data = afterE4Data({ cp: 80 }, [
      { line: ['e4'], san: 'e5', games: 700, cp: 250 },
      { line: ['e4'], san: 'c5', games: 300, cp: 150 },
    ]);
    const fromReplies = practicalEstimate(data, model, 'white', afterE4, 10, 1, settings());
    const repliesAt = (ply: number) => (700 * curve(250, 'white', ply) + 300 * curve(150, 'white', ply)) / 1000;
    expect(fromReplies.priorFrom).toBe('replies');
    expect(fromReplies.prior).toBeCloseTo(repliesAt(11), 14);
    expect(Math.abs(repliesAt(11) - repliesAt(10))).toBeGreaterThan(1e-3);

    // Replies below minGames: the own evaluation, at ply 10.
    const own = practicalEstimate(afterE4Data({ cp: 80 }, [{ line: ['e4'], san: 'e5', games: 40, cp: 250 }]),
      model, 'white', afterE4, 10, 1, settings());
    expect(own.priorFrom).toBe('own');
    expect(own.prior).toBeCloseTo(1 - curve(80, 'black', 10), 14);
    expect(Math.abs(curve(80, 'black', 10) - curve(80, 'black', 11))).toBeGreaterThan(1e-3);
  });

  it('a checkmate you deliver always stops', () => {
    const line = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'];
    const data = fixtureData(
      [
        { line: [], san: 'e4', games: 1000 },
        ...line.slice(1).map((san, i) => ({ line: line.slice(0, i + 1), san, games: 1000 })),
        { line, san: 'Qxf7#', games: 10, black: 10 },
      ],
      BAND_META,
    );
    const mate = key([...line, 'Qxf7#']);
    const est = practicalEstimate(data, model, 'white', mate, 7, 1, settings({ advantageStop: 90 }));
    expect(est.priorFrom).toBe('own');
    // Mate for White counts as +1000 cp; Black is to move.
    expect(est.prior).toBeCloseTo(1 - curve(1000, 'black', 7), 14);
    expect(est.expected!).toBeLessThan(0.9);
    expect(est.stops).toBe(true);
    // The advantage stop off: nothing stops.
    expect(practicalEstimate(data, model, 'white', mate, 7, 1, settings({ advantageStop: 101 })).stops).toBe(false);
  });

  it('never stops with the advantage stop above 100', () => {
    const data = afterE4Data({ games: 10, white: 10 }, [{ line: ['e4'], san: 'e5', games: 1000, cp: 900 }]);
    const est = practicalEstimate(data, model, 'white', afterE4, 1, 1, settings({ advantageStop: 101 }));
    expect(est.expected!).toBeGreaterThan(0.7);
    expect(est.stops).toBe(false);
  });
});
