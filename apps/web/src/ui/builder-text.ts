import {
  aboutOneIn,
  bandLabel,
  endedLabel,
  formatEval,
  gamesText,
  percent,
  terminalEvaluation,
  type OpeningData,
  type ViewMove,
} from '@opening-trainer/core';
import { MIN_GAMES } from '../data/settings';

const FROM_GAME_DATA = '(from game data)';

/**
 * A share of the in-band games from a position (`total`), with the games it rests on: "40% of
 * 1,000 games"; from fewer than `MIN_GAMES` games no percentage, only "Few games (40)"
 * (principle 5, DIRECTIVES.md 1.16 §4.4).
 */
function shareText(share: number, total: number): string {
  return total >= MIN_GAMES ? `${percent(share)} of ${gamesText(total)}` : `Few games (${total})`;
}

/**
 * A move at your turn in the line builder: its share of the `total` in-band games from the
 * position, the results of its own games, each with the games it rests on (below `MIN_GAMES`,
 * "few games ({n})" instead of the percentages), and the engine evaluation after it with your
 * win % (from your side), e.g. "40% of 1,000 games; results from 400 games: White 50%, draws 10%,
 * Black 40%; engine +0.3, 55% for you (from game data)". A move that ends the game reads
 * "…(from game data); ends the game, 100% for you (checkmate)" (or "(stalemate)").
 */
export function yourMoveText(m: ViewMove, total: number): string {
  const results =
    m.games >= MIN_GAMES
      ? `results from ${gamesText(m.games)}: White ${percent(m.white / m.games)}, draws ${percent(m.draws / m.games)}, Black ${percent(m.black / m.games)}`
      : `results from few games (${m.games})`;
  const games = m.games > 0 ? `${shareText(m.share, total)}; ${results}` : 'No games with this move';
  // A move that ends the game is scored by the rules, labelled as the drill labels it (DIRECTIVES.md
  // 1.11), never as "#1" or as game data.
  const ended = terminalEvaluation(m.to);
  if (ended) return `${games} ${FROM_GAME_DATA}; ends the game, ${Math.round(m.win ?? 50)}% for you ${endedLabel(ended)}`;
  const engine = m.evaluation && m.win !== undefined ? `; engine ${formatEval(m.evaluation)}, ${Math.round(m.win)}% for you` : '';
  return `${games}${engine} ${FROM_GAME_DATA}`;
}

/**
 * An opponent reply in the line builder: its share of the `total` in-band games from the position
 * with their count (below `MIN_GAMES`, "Few games ({n})"), and how often its position is reached
 * when it is in your repertoire, e.g. "60% of 1,000 games, reached in about 1 in 2 games (from game data)".
 */
export function replyText(m: ViewMove, total: number): string {
  const reach = m.inTree && m.reach !== undefined && m.reach > 0 ? `, reached in ${aboutOneIn(m.reach)}` : '';
  return `${shareText(m.share, total)}${reach} ${FROM_GAME_DATA}`;
}

/** A position the bundle has no moves from: "No games from this position at rapid, 800–999 (from game data)". */
export function noMovesText(meta: OpeningData['meta']): string {
  return `No games from this position at ${bandLabel(meta)} ${FROM_GAME_DATA}`;
}
