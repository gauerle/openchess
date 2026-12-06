import { Chess } from 'chessops/chess';
import { sideToMove, terminalEvaluation, winPercent, type Evaluation, type OpeningData, type Side } from './opening-data';
import { positionKey, type PositionKey } from './position-key';
import { practicalEstimate, practicalModelFor } from './practical-eval';
import type { LineEnd } from './reasons';
import { playFromKey, type Card, type Repertoire, type RepertoireSettings } from './repertoire';
import { compareCards } from './session';

/** A move from a position in the line builder (breadboard N21), with the bundle's numbers. */
export interface ViewMove {
  /** Standard UCI. */
  uci: string;
  san: string;
  to: PositionKey;
  /** In-band games with the move, its share of the position's in-band games, and their results. */
  games: number;
  share: number;
  white: number;
  draws: number;
  black: number;
  /** The evaluation of the position after the move (the bundle's, else a finished game's). */
  evaluation?: Evaluation;
  /** Your win % after the move (Lichess formula, from your side), when evaluated. */
  win?: number;
  /** Your turn: among the card's accepted moves. */
  mine: boolean;
  /** The position after the move is in your side's tree; `reach` is its reach there. */
  inTree: boolean;
  reach?: number;
}

export interface PositionView {
  key: PositionKey;
  side: Side;
  turn: 'yours' | 'theirs';
  /** By games descending, then uci; at your turn, accepted moves the bundle does not have come last. */
  moves: ViewMove[];
  /** The in-band games of all moves from the position: what each move's `share` rests on. */
  games: number;
  /** Your card here, at your turn. */
  card?: Card;
  /** Your win % here, when evaluated. */
  win?: number;
  /**
   * Why no move continues from here, at the opponent's turn in your tree: the stop of the card
   * whose move led here, else `'goal'` when no reply is in the tree (`inTree`; a reply whose
   * position is reached by another order counts, so the line goes on there).
   */
  stop?: 'advantage' | 'depth' | 'goal';
}

const START = positionKey(Chess.default());

function evaluationOf(data: OpeningData, key: PositionKey): Evaluation | undefined {
  return data.positions.get(key)?.evaluation ?? terminalEvaluation(key);
}

/** The cards of yours whose move enters `key` in the tree (its parent moves from your positions). */
function enteringCards(rep: Repertoire, side: Side, key: PositionKey): Card[] {
  return (rep.sides[side].parents.get(key) ?? []).flatMap((p) => {
    const card = rep.cards.get(p.from);
    return card && card.side === side && card.accepted[0] === p.uci ? [card] : [];
  });
}

/**
 * One position of the line builder (DIRECTIVES.md §4.2 "Building by hand"): the bundle's moves
 * from `key` with their share, results, evaluation and your win %; at your turn your card and
 * which moves are accepted; for every move whether the position after it is in your tree, with its
 * reach; and, at the opponent's turn in your tree, why the line stops there.
 */
export function positionView(data: OpeningData, rep: Repertoire, side: Side, key: PositionKey): PositionView {
  const tree = rep.sides[side];
  const turn = sideToMove(key) === side ? 'yours' : 'theirs';
  const card = turn === 'yours' ? rep.cards.get(key) : undefined;
  const accepted = card?.accepted ?? [];
  const stats = data.positions.get(key)?.moves ?? [];
  const total = stats.reduce((sum, m) => sum + m.games, 0);

  const viewMove = (uci: string, san: string, to: PositionKey, games: number, white: number, draws: number, black: number): ViewMove => {
    const evaluation = evaluationOf(data, to);
    const reach = tree.reach.get(to);
    return {
      uci,
      san,
      to,
      games,
      share: total > 0 ? games / total : 0,
      white,
      draws,
      black,
      ...(evaluation ? { evaluation, win: winPercent(evaluation, side) } : {}),
      mine: accepted.includes(uci),
      inTree: reach !== undefined,
      ...(reach !== undefined ? { reach } : {}),
    };
  };

  const moves = stats.map((m) => viewMove(m.uci, m.san, m.to, m.games, m.white, m.draws, m.black));
  for (const uci of accepted) {
    if (moves.some((m) => m.uci === uci)) continue;
    const played = playFromKey(key, uci);
    if (played) moves.push(viewMove(played.uci, played.san, played.to, 0, 0, 0, 0));
  }

  const own = evaluationOf(data, key);
  const view: PositionView = {
    key,
    side,
    turn,
    moves,
    games: total,
    ...(card ? { card } : {}),
    ...(own ? { win: winPercent(own, side) } : {}),
  };
  if (turn === 'theirs' && tree.reach.has(key)) {
    const stop = enteringCards(rep, side, key).find((c) => c.stop)?.stop;
    if (stop) view.stop = stop;
    else if (!moves.some((m) => m.inTree)) view.stop = 'goal';
  }
  return view;
}

/**
 * Why the line stops at `key`, a position after your move in your tree (`positionView`'s `stop`),
 * with the numbers to show (`lineEndText`): checkmate when your move mates; the advantage stop with
 * `practicalEstimate` judged where the position entered the tree (the ply after the card of its
 * first parent move, the position's reach); the repertoire depth; or no reply above the goal.
 * `undefined` when the line goes on, or `key` is not such a position.
 */
export function lineEnd(
  data: OpeningData,
  rep: Repertoire,
  side: Side,
  key: PositionKey,
  settings: RepertoireSettings,
): LineEnd | undefined {
  const stop = positionView(data, rep, side, key).stop;
  switch (stop) {
    case undefined:
      return undefined;
    case 'depth':
      return { stop: 'depth', depth: settings.depth };
    case 'goal':
      return { stop: 'goal' };
    case 'advantage': {
      if (terminalEvaluation(key)?.mate !== undefined) return { stop: 'checkmate' };
      const model = practicalModelFor(data.meta);
      const parent = enteringCards(rep, side, key)[0];
      const reach = rep.sides[side].reach.get(key);
      if (!model || !parent || reach === undefined) return { stop: 'advantage', points: 0, games: 0 };
      const estimate = practicalEstimate(data, model, side, key, parent.ply + 1, reach, settings);
      return {
        stop: 'advantage',
        ...(estimate.expected !== undefined ? { expected: estimate.expected } : {}),
        points: estimate.points,
        games: estimate.games,
      };
    }
  }
}

/**
 * Where "Next open branch" goes in the line builder (DIRECTIVES.md §4.2): the moves from the start
 * into the nearest opponent reply on `line` (deepest position first) whose position is in your tree
 * (`positionView`'s `inTree`) and not in `walked`, the most reached first; else the path to the most
 * reached card of yours not walked (repertoire order on ties); else `undefined`: every position of
 * yours has been walked.
 */
export function nextOpenBranch(
  data: OpeningData,
  rep: Repertoire,
  side: Side,
  line: readonly { uci: string; san: string }[],
  walked: ReadonlySet<PositionKey>,
): { uci: string; san: string }[] | undefined {
  const tree = rep.sides[side];
  if (tree.reach.size === 0) return undefined;
  const keys: PositionKey[] = [START];
  for (const m of line) {
    const to = playFromKey(keys.at(-1)!, m.uci)?.to;
    if (to === undefined) break;
    keys.push(to);
  }
  for (let i = keys.length - 1; i >= 0; i--) {
    const at = keys[i]!;
    if (sideToMove(at) === side || !tree.reach.has(at)) continue;
    const open = positionView(data, rep, side, at)
      .moves.filter((m) => m.inTree && !walked.has(m.to))
      .sort((a, b) => b.reach! - a.reach! || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0));
    const next = open[0];
    if (next) return [...line.slice(0, i), { uci: next.uci, san: next.san }];
  }
  const open = [...rep.cards.values()]
    .filter((c) => c.side === side && !walked.has(c.key))
    .sort((a, b) => b.reach - a.reach || compareCards(a, b));
  return open[0]?.path.map(({ uci, san }) => ({ uci, san }));
}

/**
 * The cards of `before` that `after` no longer has (`before`'s order), e.g. after a change to the
 * followed move at one of your positions. Their review history is kept: they return with the line.
 */
export function droppedCards(before: Repertoire, after: Repertoire): PositionKey[] {
  return [...before.cards.keys()].filter((key) => !after.cards.has(key));
}
