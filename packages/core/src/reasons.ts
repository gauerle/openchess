import { sideToMove, type Evaluation, type OpeningData } from './opening-data';
import type { PositionKey } from './position-key';
import type { MoveReason } from './practical';
import type { Pick } from './repertoire';

const FROM_GAME_DATA = '(from game data)';

/**
 * How often a position is reached, as "about 1 in N games": N = round(1 / reach) below 20, else
 * 1 / reach to two significant digits. Reach 1 is "every game"; a reach that rounds to 1 in 1 is
 * "almost every game". Returns a phrase, not a sentence: callers show it inside a sentence ending
 * "(from game data)". Throws a `RangeError` when `reach` is not above 0 (zero, negative or NaN).
 */
export function aboutOneIn(reach: number): string {
  if (!(reach > 0)) throw new RangeError(`reach must be above 0, got ${reach}`);
  if (reach >= 1) return 'every game';
  const inverse = 1 / reach;
  const n = inverse < 20 ? Math.round(inverse) : Number(inverse.toPrecision(2));
  if (n <= 1) return 'almost every game';
  return `about 1 in ${n} games`;
}

/**
 * An evaluation from White's point of view: pawns with one decimal ("+0.2", "−1.5" with a minus
 * sign, "0.0" when it rounds to level), or "#N" for mate ("#-2" when Black mates).
 * With neither cp nor mate it reads as level, as `winPercent` does.
 */
export function formatEval(e: Evaluation): string {
  if (e.mate !== undefined) return `#${e.mate}`;
  const cp = e.cp ?? 0;
  const tenths = Math.round(Math.abs(cp) / 10);
  if (tenths === 0) return '0.0';
  const pawns = (tenths / 10).toFixed(1);
  return cp > 0 ? `+${pawns}` : `−${pawns}`;
}

/**
 * The source label of a finished position's evaluation, scored by the rules (`terminalEvaluation`):
 * "(checkmate)" or "(stalemate)" (DIRECTIVES.md 1.11 §5.1).
 */
export function endedLabel(e: Evaluation): '(checkmate)' | '(stalemate)' {
  return e.mate !== undefined ? '(checkmate)' : '(stalemate)';
}

/**
 * The bundle's rating band and time control, e.g. "rapid, 800–999". `meta.rating_band` is written
 * by the pipeline as "low-high" for the range [low, high), so it reads as low–(high − 1). A band in
 * another form is shown as stored; a missing part is left out; with neither, "your level".
 */
export function bandLabel(meta: OpeningData['meta']): string {
  const parts: string[] = [];
  if (meta.time_control) parts.push(meta.time_control);
  const band = meta.rating_band;
  if (band) {
    const range = /^(\d+)-(\d+)$/.exec(band);
    parts.push(range ? `${range[1]}–${Number(range[2]) - 1}` : band);
  }
  return parts.length > 0 ? parts.join(', ') : 'your level';
}

/** The label for a card or lesson name: the start position has none and shows "Starting position". */
export function nameLabel(name: string): string {
  return name === '' ? 'Starting position' : name;
}

/** A share in [0, 1] as a whole percentage; above 0 but rounding to 0 reads "under 1%". */
export function percent(share: number): string {
  const rounded = Math.round(share * 100);
  return rounded === 0 && share > 0 ? 'under 1%' : `${rounded}%`;
}

/**
 * The reason line for a move. `practical`, `popular-no-eval` and `introduced` state the bundle's
 * numbers in the reason (share at the band, and the engine score when there is an evaluation),
 * labelled "(from game data)". A share resting on fewer than `minGames` in-band games from the
 * position (`games / share`) is not stated: "Played at rapid, 800–999, few games (40), engine
 * +0.3 (from game data)" (principle 5, DIRECTIVES 1.16 §4.4). `pick` names the pick
 * `reason.pickId` among `picks`; `edited` is the user's own choice.
 */
export function reasonText(r: MoveReason, meta: OpeningData['meta'], picks: readonly Pick[], minGames: number): string {
  switch (r.rule) {
    case 'pick': {
      const pick = picks.find((p) => p.id === r.pickId);
      return pick ? `From the line you picked: ${nameLabel(pick.name)}` : 'From the line you picked';
    }
    case 'edited':
      return 'Your choice';
    case 'practical':
    case 'popular-no-eval':
    case 'introduced': {
      const band = bandLabel(meta);
      // The share rests on the position's in-band games: games / share.
      const total = r.share > 0 ? Math.round(r.games / r.share) : 0;
      const played =
        r.games === 0
          ? `No games with this move at ${band}`
          : total < minGames
            ? `Played at ${band}, few games (${total})`
            : `Played in ${percent(r.share)} of games at ${band}`;
      const engine = r.evaluation ? `, engine ${formatEval(r.evaluation)}` : '';
      return `${played}${engine} ${FROM_GAME_DATA}`;
    }
  }
}

/** A count of games with its thousands separated by commas: "1 game", "1,234 games". */
export function gamesText(n: number): string {
  const digits = String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${digits} ${n === 1 ? 'game' : 'games'}`;
}

/**
 * The most played move from `key` (at `ply`, the start being ply 0) with its share of the in-band
 * games from the position and their count, e.g. "Next move at your level: 1…c5 in 28% of 1,000
 * games (from game data)". From fewer than `minGames` games no share is stated, only that there
 * are few, with their count: "Next move at your level: 2…Nc6, few games (12) (from game data)"
 * (principle 5, DIRECTIVES 1.16 §4.4). `ply` must match the key's side to move (even for White,
 * odd for Black): the side picks "." or "…" and `ply` the move number. `undefined` when the
 * position is not in the data or has no moves.
 */
export function gameDataLine(data: OpeningData, key: PositionKey, ply: number, minGames: number): string | undefined {
  const position = data.positions.get(key);
  const top = position?.moves[0];
  if (!position || !top) return undefined;
  const total = position.moves.reduce((sum, m) => sum + m.games, 0);
  const number = Math.floor(ply / 2) + 1;
  const move = sideToMove(key) === 'white' ? `${number}.${top.san}` : `${number}…${top.san}`;
  const share = total >= minGames ? ` in ${percent(top.games / total)} of ${gamesText(total)}` : `, few games (${total})`;
  return `Next move at your level: ${move}${share} ${FROM_GAME_DATA}`;
}

/**
 * Why a line stops after your move (DIRECTIVES.md §4.2): checkmate; the advantage stop with
 * `practicalEstimate`'s expected score and the games at your rating that reached the position
 * (`expected` is missing when there is no estimate); the repertoire depth; or no reply above the
 * coverage goal.
 */
export type LineEnd =
  | { stop: 'checkmate' }
  | { stop: 'advantage'; expected?: number; points: number; games: number }
  | { stop: 'depth'; depth: number }
  | { stop: 'goal' };

/** Half points as written in a score table: 120, 120.5. */
function halfPoints(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * The "Line ends: …" line, shared by the drill and the line builder, e.g. "Line ends: advantage,
 * about 71% at your level, 450 of 600 games (from game data)". The games part only when there are
 * games; the depth line states a setting, so it carries no game-data label.
 */
export function lineEndText(end: LineEnd): string {
  switch (end.stop) {
    case 'checkmate':
      return 'Line ends: checkmate';
    case 'advantage': {
      if (end.expected === undefined) return 'Line ends: advantage';
      const games = end.games > 0 ? `, ${halfPoints(end.points)} of ${end.games} games` : '';
      return `Line ends: advantage, about ${Math.round(end.expected * 100)}% at your level${games} ${FROM_GAME_DATA}`;
    }
    case 'depth':
      return `Line ends: repertoire depth, ${end.depth} of your moves`;
    case 'goal':
      return `Line ends: no reply above your goal ${FROM_GAME_DATA}`;
  }
}
