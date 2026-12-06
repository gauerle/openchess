import { winPercent, type Evaluation, type Side } from './opening-data';
import { SOUND_MARGIN } from './practical';

/** Answers at or under this many seconds are fast (DIRECTIVES §5.1). */
const FAST_SECONDS = 20;

/**
 * The grade of an accepted, unassisted move (DIRECTIVES §5.1): Good when it is the first try in
 * the item and takes at most 20 s; Hard when it takes longer, comes after a miss earlier in the
 * item, or is the retry after a slip.
 */
export function gradeCorrect(o: { seconds: number; earlierMissInItem: boolean; afterSlip: boolean }): 'good' | 'hard' {
  if (o.earlierMissInItem || o.afterSlip || o.seconds > FAST_SECONDS) return 'hard';
  return 'good';
}

/**
 * Whether a move is sound (DIRECTIVES §5.1): the win probability after it, for the side that
 * moved, is within 4 percentage points of the win probability after the engine's best move.
 * Both evaluations are from White's point of view, as stored.
 */
export function isSound(best: Evaluation, played: Evaluation, mover: Side): boolean {
  return winPercent(played, mover) >= winPercent(best, mover) - SOUND_MARGIN;
}
