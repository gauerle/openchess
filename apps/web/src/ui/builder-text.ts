import {
  aboutOneIn,
  bandLabel,
  endedLabel,
  formatEval,
  percent,
  terminalEvaluation,
  type OpeningData,
  type ViewMove,
} from '@opening-trainer/core';

const FROM_GAME_DATA = '(from game data)';

/**
 * A move at your turn in the line builder: its share at your level, the results of its games and
 * the engine evaluation after it, with your win % (from your side), e.g. "40% of games: White 50%,
 * draws 10%, Black 40%; engine +0.3, 55% for you (from game data)". A move that ends the game reads
 * "…(from game data); ends the game, 100% for you (checkmate)" (or "(stalemate)").
 */
export function yourMoveText(m: ViewMove): string {
  const games =
    m.games > 0
      ? `${percent(m.share)} of games: White ${percent(m.white / m.games)}, draws ${percent(m.draws / m.games)}, Black ${percent(m.black / m.games)}`
      : 'No games with this move';
  // A move that ends the game is scored by the rules, labelled as the drill labels it (DIRECTIVES.md
  // 1.11), never as "#1" or as game data.
  const ended = terminalEvaluation(m.to);
  if (ended) return `${games} ${FROM_GAME_DATA}; ends the game, ${Math.round(m.win ?? 50)}% for you ${endedLabel(ended)}`;
  const engine = m.evaluation && m.win !== undefined ? `; engine ${formatEval(m.evaluation)}, ${Math.round(m.win)}% for you` : '';
  return `${games}${engine} ${FROM_GAME_DATA}`;
}

/**
 * An opponent reply in the line builder: its share at your level, and how often its position is
 * reached when it is in your repertoire, e.g. "60% of games, reached in about 1 in 2 games (from game data)".
 */
export function replyText(m: ViewMove): string {
  const reach = m.inTree && m.reach !== undefined && m.reach > 0 ? `, reached in ${aboutOneIn(m.reach)}` : '';
  return `${percent(m.share)} of games${reach} ${FROM_GAME_DATA}`;
}

/** A position the bundle has no moves from: "No games from this position at rapid, 800–999 (from game data)". */
export function noMovesText(meta: OpeningData['meta']): string {
  return `No games from this position at ${bandLabel(meta)} ${FROM_GAME_DATA}`;
}
