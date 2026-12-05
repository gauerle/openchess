import { makeSan } from 'chessops/san';
import {
  openingDataFromRows,
  positionKey,
  replaySan,
  standardUci,
  type MoveRow,
  type OpeningData,
  type PositionKey,
  type PositionRow,
} from '../src/index';
import { parseSanLenient } from '../src/replay';

export interface FixtureEntry {
  /** SAN moves from the start position leading to the position the move is played in. */
  line: string[];
  san: string;
  /** In-band games for the move (`moves.games`). */
  games: number;
  /** Evaluation of the position after the move (White's view, depth 30). */
  cp?: number;
  mate?: number;
  /** Results of the games with the move; default 0 each. */
  white?: number;
  draws?: number;
  black?: number;
}

/** The committed bundle's band and time control: the pinned practical model applies to them. */
export const BAND_META: readonly (readonly [string, string])[] = [
  ['rating_band', '800-1000'],
  ['time_control', 'rapid'],
];

/**
 * Builds opening data from SAN lines: each entry adds one move after `line`, with the keys computed.
 * A position's `games` is the larger of the games of the moves into it and out of it. `meta` is
 * empty unless given (then no practical model applies and the advantage stop is off).
 */
export function fixtureData(
  entries: readonly FixtureEntry[],
  meta: readonly (readonly [string, string])[] = [],
): OpeningData {
  const games = new Map<PositionKey, { into: number; out: number }>();
  const evals = new Map<PositionKey, { cp: number | null; mate: number | null }>();
  const moves: MoveRow[] = [];
  const count = (key: PositionKey) => games.get(key) ?? games.set(key, { into: 0, out: 0 }).get(key)!;

  for (const entry of entries) {
    const replayed = replaySan(entry.line);
    if (!replayed.ok) throw new Error(`illegal line ${entry.line.join(' ')}: ${replayed.error.san}`);
    const pos = replayed.value;
    const move = parseSanLenient(pos, entry.san);
    if (!move) throw new Error(`illegal move ${entry.san} after ${entry.line.join(' ') || 'the start'}`);
    const from = positionKey(pos);
    const uci = standardUci(pos, move);
    const san = makeSan(pos, move);
    if (moves.some(([f, u]) => f === from && u === uci)) throw new Error(`duplicate move ${san} after ${entry.line.join(' ')}`);
    pos.play(move);
    const to = positionKey(pos);

    moves.push([from, uci, san, to, entry.games, entry.white ?? 0, entry.draws ?? 0, entry.black ?? 0]);
    count(from).out += entry.games;
    count(to).into += entry.games;
    if (entry.cp !== undefined || entry.mate !== undefined) {
      evals.set(to, { cp: entry.cp ?? null, mate: entry.mate ?? null });
    }
  }

  const positions: PositionRow[] = [...games].map(([key, { into, out }]) => {
    const e = evals.get(key);
    return [key, Math.max(into, out), e?.cp ?? null, e?.mate ?? null, e ? 30 : null];
  });
  return openingDataFromRows(meta, positions, moves);
}
