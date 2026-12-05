import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import type { PositionKey } from './position-key';

export type Side = 'white' | 'black';

/** An engine evaluation from White's point of view: centipawns or moves to mate. */
export interface Evaluation {
  cp?: number;
  /** Moves to mate: positive when White mates, negative when Black mates; never 0 (see `terminalEvaluation`). */
  mate?: number;
  depth: number;
}

/** A move from a position, with in-band games and their results (bundle table `moves`). */
export interface MoveStat {
  /** Standard UCI as the bundle writes it: castling is the king's two-square move (e1g1), see `uci.ts`. */
  uci: string;
  san: string;
  to: PositionKey;
  games: number;
  white: number;
  draws: number;
  black: number;
}

export interface PositionStat {
  key: PositionKey;
  /** Every game that reached the position (not only in-band moves, see shaping F2). */
  games: number;
  evaluation?: Evaluation;
  /** Sorted by games descending, then uci ascending. */
  moves: readonly MoveStat[];
}

export interface OpeningData {
  meta: Readonly<Record<string, string>>;
  positions: ReadonlyMap<PositionKey, PositionStat>;
}

/** A row of the bundle's `positions` table: key, games, eval_cp, eval_mate, eval_depth. */
export type PositionRow = [key: string, games: number, cp: number | null, mate: number | null, depth: number | null];

/** A row of the bundle's `moves` table: from_key, uci, san, to_key, games, white, draws, black. */
export type MoveRow = [
  from: string,
  uci: string,
  san: string,
  to: string,
  games: number,
  white: number,
  draws: number,
  black: number,
];

function evaluationFrom(
  key: PositionKey,
  cp: number | null,
  mate: number | null,
  depth: number | null,
): Evaluation | undefined {
  if (depth === null) return undefined;
  if (mate === 0) return terminalEvaluation(key);
  if (mate !== null) return { mate, depth };
  if (cp !== null) return { cp, depth };
  return undefined;
}

/**
 * Builds opening data from the rows of a bundle's `meta`, `positions` and `moves` tables.
 * Keys are taken as stored: the pipeline writes them with the same rule as `positionKey()`.
 * A stored mate 0 is replaced by the position's `terminalEvaluation`, so `Evaluation.mate` is never 0.
 * Throws when a move starts from a position that has no row (the bundle's foreign key guarantees one).
 */
export function openingDataFromRows(
  meta: readonly (readonly [string, string])[],
  positions: readonly PositionRow[],
  moves: readonly MoveRow[],
): OpeningData {
  const movesFrom = new Map<PositionKey, MoveStat[]>();
  for (const [key] of positions) movesFrom.set(key as PositionKey, []);
  for (const [from, uci, san, to, games, white, draws, black] of moves) {
    const list = movesFrom.get(from as PositionKey);
    if (!list) throw new Error(`move ${uci} starts from a position with no position row: ${from}`);
    list.push({ uci, san, to: to as PositionKey, games, white, draws, black });
  }
  const byKey = new Map<PositionKey, PositionStat>();
  for (const [rawKey, games, cp, mate, depth] of positions) {
    const key = rawKey as PositionKey;
    const list = movesFrom.get(key)!;
    list.sort((a, b) => b.games - a.games || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0));
    const evaluation = evaluationFrom(key, cp, mate, depth);
    byKey.set(key, evaluation ? { key, games, evaluation, moves: list } : { key, games, moves: list });
  }
  return { meta: Object.fromEntries(meta), positions: byKey };
}

const CP_LIMIT = 1000;

/**
 * Win probability in percent for `side` (Lichess formula, DIRECTIVES.md §5.1):
 * 50 + 50 × (2 / (1 + e^(−0.00368208 × cp)) − 1), cp clamped to [−1000, 1000].
 * Mate for the side gives 100, mate against it 0. No cp and no mate gives 50.
 */
export function winPercent(e: Evaluation, side: Side): number {
  let white: number;
  if (e.mate !== undefined) {
    white = e.mate > 0 ? 100 : 0;
  } else if (e.cp !== undefined) {
    const cp = Math.max(-CP_LIMIT, Math.min(CP_LIMIT, e.cp));
    white = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  } else {
    white = 50;
  }
  return side === 'white' ? white : 100 - white;
}

/** The side to move, read from the key's second field. */
export function sideToMove(key: PositionKey): Side {
  return key.split(' ')[1] === 'b' ? 'black' : 'white';
}

/**
 * The evaluation of a position where the game is over, in White's view: checkmate is mate in 1
 * for the side that delivered it (`mate: -1` when White is mated, `mate: 1` when Black is),
 * stalemate is `cp: 0`; both at depth 0. `undefined` when the game goes on or the key is invalid.
 */
export function terminalEvaluation(key: PositionKey): Evaluation | undefined {
  const setup = parseFen(key);
  if (setup.isErr) return undefined;
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return undefined;
  if (pos.value.isCheckmate()) return { mate: pos.value.turn === 'white' ? -1 : 1, depth: 0 };
  if (pos.value.isStalemate()) return { cp: 0, depth: 0 };
  return undefined;
}
