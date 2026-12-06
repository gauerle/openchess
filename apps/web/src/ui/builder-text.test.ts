import type { PositionKey, ViewMove } from '@opening-trainer/core';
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

describe('line builder text', () => {
  it('states a move of yours with its results, evaluation and your win %, from game data', () => {
    expect(yourMoveText(move({ evaluation: { cp: 30, depth: 30 }, win: 55.4 }))).toBe(
      '40% of games: White 50%, draws 10%, Black 40%; engine +0.3, 55% for you (from game data)',
    );
    // Black sees the same evaluation (White's view) with its own win %.
    expect(yourMoveText(move({ evaluation: { cp: 300, depth: 30 }, win: 24.9 }))).toBe(
      '40% of games: White 50%, draws 10%, Black 40%; engine +3.0, 25% for you (from game data)',
    );
  });

  it('leaves the evaluation out when there is none, and says when a move has no games', () => {
    expect(yourMoveText(move({}))).toBe('40% of games: White 50%, draws 10%, Black 40% (from game data)');
    expect(yourMoveText(move({ games: 0, share: 0, white: 0, draws: 0, black: 0 }))).toBe('No games with this move (from game data)');
  });

  it('states a reply with its share, and its reach when it is in your repertoire', () => {
    expect(replyText(move({ share: 0.6, inTree: true, reach: 0.6 }))).toBe('60% of games, reached in about 1 in 2 games (from game data)');
    expect(replyText(move({ share: 0.004 }))).toBe('under 1% of games (from game data)');
  });

  it('says when the bundle has no moves from a position', () => {
    expect(noMovesText({ rating_band: '800-1000', time_control: 'rapid' })).toBe(
      'No games from this position at rapid, 800–999 (from game data)',
    );
  });
});
