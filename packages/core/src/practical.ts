import {
  sideToMove,
  terminalEvaluation,
  winPercent,
  type Evaluation,
  type MoveStat,
  type OpeningData,
} from './opening-data';
import type { PositionKey } from './position-key';

/** Why a move is your move at a position, with the numbers a reason line shows. */
export interface MoveReason {
  /** Standard UCI (castling e1g1, see `uci.ts`). */
  uci: string;
  san: string;
  /** In-band games with the move. */
  games: number;
  /** `games` over the sum of in-band games of all moves from the position, in [0, 1]. */
  share: number;
  /** Evaluation of the position after the move, White's view; undefined when there is none. */
  evaluation?: Evaluation;
  rule: 'practical' | 'popular-no-eval' | 'pick' | 'edited' | 'introduced';
  /** Set when `rule` is 'pick': the id of the pick whose line set the move. */
  pickId?: number;
}

/** Win probability a move must be within, in percentage points, of the best move's (DIRECTIVES.md §5.1). */
export const SOUND_MARGIN = 4;

function byGamesThenUci(a: MoveStat, b: MoveStat): number {
  return b.games - a.games || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0);
}

/**
 * The Practical move (DIRECTIVES.md §8): among moves whose resulting position has an evaluation
 * (the bundle's, or `terminalEvaluation` when the move ends the game), keep those within 4% win
 * probability of the best for the side to move, and choose the most played, then the smaller uci.
 * When no move has an evaluation, the most played move (`popular-no-eval`).
 * `undefined` when the position is not in the data or has no moves.
 */
export function practicalMove(data: OpeningData, key: PositionKey): MoveReason | undefined {
  const position = data.positions.get(key);
  if (!position || position.moves.length === 0) return undefined;

  const mover = sideToMove(key);
  const total = position.moves.reduce((sum, m) => sum + m.games, 0);
  const evaluated = position.moves.flatMap((move) => {
    const evaluation = data.positions.get(move.to)?.evaluation ?? terminalEvaluation(move.to);
    return evaluation ? [{ move, evaluation, win: winPercent(evaluation, mover) }] : [];
  });

  const reason = (move: MoveStat, rule: MoveReason['rule'], evaluation?: Evaluation): MoveReason => ({
    uci: move.uci,
    san: move.san,
    games: move.games,
    share: total > 0 ? move.games / total : 0,
    ...(evaluation ? { evaluation } : {}),
    rule,
  });

  if (evaluated.length === 0) {
    const [popular] = [...position.moves].sort(byGamesThenUci);
    return reason(popular!, 'popular-no-eval');
  }

  const best = Math.max(...evaluated.map((e) => e.win));
  const [chosen] = evaluated
    .filter((e) => e.win >= best - SOUND_MARGIN)
    .sort((a, b) => byGamesThenUci(a.move, b.move));
  return reason(chosen!.move, 'practical', chosen!.evaluation);
}
