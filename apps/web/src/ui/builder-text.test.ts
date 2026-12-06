import { keyAfterMoves, terminalEvaluation, winPercent, type PositionKey, type ViewMove } from '@opening-trainer/core';
import { describe, expect, it } from 'vitest';
import { noMovesText, replyText, yourMoveText } from './builder-text';

const move = (more: Partial<ViewMove>): ViewMove => ({
  uci: 'e2e4',
  san: 'e4',
  to: 'k' as PositionKey,
  games: 1000,
  share: 0.4,
  white: 500,
  draws: 100,
  black: 400,
  mine: false,
  inTree: false,
  ...more,
});

/** The in-band games of every move from the position of `move` (its 1,000 games are 40% of them). */
const TOTAL = 2500;

describe('line builder text', () => {
  it('states a move of yours with its share and results, each with the games it rests on, its evaluation and your win %, from game data', () => {
    expect(yourMoveText(move({ evaluation: { cp: 30, depth: 30 }, win: 55.4 }), TOTAL)).toBe(
      '40% of 2,500 games; results from 1,000 games: White 50%, draws 10%, Black 40%; engine +0.3, 55% for you (from game data)',
    );
    // Black sees the same evaluation (White's view) with its own win %.
    expect(yourMoveText(move({ evaluation: { cp: 300, depth: 30 }, win: 24.9 }), TOTAL)).toBe(
      '40% of 2,500 games; results from 1,000 games: White 50%, draws 10%, Black 40%; engine +3.0, 25% for you (from game data)',
    );
  });

  it('leaves the evaluation out when there is none, and says when a move has no games', () => {
    expect(yourMoveText(move({}), TOTAL)).toBe('40% of 2,500 games; results from 1,000 games: White 50%, draws 10%, Black 40% (from game data)');
    expect(yourMoveText(move({ games: 0, share: 0, white: 0, draws: 0, black: 0 }), TOTAL)).toBe('No games with this move (from game data)');
  });

  it('shows "few games" with the count instead of percentages from fewer than 50 games (DIRECTIVES 1.16 §4.4)', () => {
    // The move has 49 games: its share stands, its results do not.
    expect(yourMoveText(move({ games: 49, share: 0.0196, white: 20, draws: 9, black: 20 }), TOTAL)).toBe(
      '2% of 2,500 games; results from few games (49) (from game data)',
    );
    // Exactly 50 is enough.
    expect(yourMoveText(move({ games: 50, share: 0.02, white: 25, draws: 5, black: 20 }), TOTAL)).toBe(
      '2% of 2,500 games; results from 50 games: White 50%, draws 10%, Black 40% (from game data)',
    );
    // 40 games from the position: neither the share nor the results.
    expect(yourMoveText(move({ games: 12, share: 0.3, white: 6, draws: 2, black: 4, evaluation: { cp: 30, depth: 30 }, win: 55.4 }), 40)).toBe(
      'Few games (40); results from few games (12); engine +0.3, 55% for you (from game data)',
    );
  });

  it('names a move that ends the game by the rules, not as an engine score or "from game data"', () => {
    const mated = keyAfterMoves(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']);
    if (!mated.ok) throw new Error('the line does not replay');
    const mate = terminalEvaluation(mated.value)!;
    expect(yourMoveText(move({ san: 'Qxf7#', to: mated.value, evaluation: mate, win: winPercent(mate, 'white') }), TOTAL)).toBe(
      '40% of 2,500 games; results from 1,000 games: White 50%, draws 10%, Black 40% (from game data); ends the game, 100% for you (checkmate)',
    );
    const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - -' as PositionKey;
    const draw = terminalEvaluation(stalemate)!;
    expect(yourMoveText(move({ games: 0, share: 0, white: 0, draws: 0, black: 0, to: stalemate, evaluation: draw, win: 50 }), TOTAL)).toBe(
      'No games with this move (from game data); ends the game, 50% for you (stalemate)',
    );
  });

  it('states a reply with its share and the games it rests on, and its reach when it is in your repertoire', () => {
    expect(replyText(move({ share: 0.6, inTree: true, reach: 0.6 }), TOTAL)).toBe(
      '60% of 2,500 games, reached in about 1 in 2 games (from game data)',
    );
    expect(replyText(move({ share: 0.004 }), TOTAL)).toBe('under 1% of 2,500 games (from game data)');
    expect(replyText(move({ share: 0.5 }), 1)).toBe('Few games (1) (from game data)');
  });

  it('says when the bundle has no moves from a position', () => {
    expect(noMovesText({ rating_band: '800-1000', time_control: 'rapid' })).toBe(
      'No games from this position at rapid, 800–999 (from game data)',
    );
  });
});
