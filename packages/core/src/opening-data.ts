import type { PositionKey } from './position-key';

export type Side = 'white' | 'black';

/** An engine evaluation from White's point of view: centipawns or moves to mate (positive: White mates). */
export interface Evaluation {
  cp?: number;
  mate?: number;
  depth: number;
}

/** A move from a position, with in-band games and their results (bundle table `moves`). */
export interface MoveStat {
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
  moves: MoveStat[];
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

function evaluationFrom(cp: number | null, mate: number | null, depth: number | null): Evaluation | undefined {
  if (depth === null) return undefined;
  if (mate !== null) return { mate, depth };
  if (cp !== null) return { cp, depth };
  return undefined;
}

/**
 * Builds opening data from the rows of a bundle's `meta`, `positions` and `moves` tables.
 * Keys are taken as stored: the pipeline writes them with the same rule as `positionKey()`.
 * Throws when a move starts from a position that has no row (the bundle's foreign key guarantees one).
 */
export function openingDataFromRows(
  meta: readonly (readonly [string, string])[],
  positions: readonly PositionRow[],
  moves: readonly MoveRow[],
): OpeningData {
  const byKey = new Map<PositionKey, PositionStat>();
  for (const [key, games, cp, mate, depth] of positions) {
    const evaluation = evaluationFrom(cp, mate, depth);
    const stat: PositionStat = { key: key as PositionKey, games, moves: [] };
    if (evaluation) stat.evaluation = evaluation;
    byKey.set(key as PositionKey, stat);
  }
  for (const [from, uci, san, to, games, white, draws, black] of moves) {
    const stat = byKey.get(from as PositionKey);
    if (!stat) throw new Error(`move ${uci} starts from a position with no position row: ${from}`);
    stat.moves.push({ uci, san, to: to as PositionKey, games, white, draws, black });
  }
  for (const stat of byKey.values()) {
    stat.moves.sort((a, b) => b.games - a.games || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0));
  }
  return { meta: Object.fromEntries(meta), positions: byKey };
}

const CP_LIMIT = 1000;

/**
 * Win probability in percent for `side` (Lichess formula, DIRECTIVES.md §8):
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
