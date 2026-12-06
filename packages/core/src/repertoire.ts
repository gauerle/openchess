import { Chess, normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { ecoNameAt, type EcoGraph } from './eco/graph';
import { sideToMove, terminalEvaluation, type OpeningData, type Side } from './opening-data';
import { positionKey, type PositionKey } from './position-key';
import { practicalMove, type MoveReason } from './practical';
import { practicalEstimate, practicalModelFor, type PracticalModel } from './practical-eval';
import { parseSanLenient } from './replay';
import { normaliseUci, standardUci } from './uci';

/** An ECO line you chose to play, as one side. */
export interface Pick {
  id: number;
  side: Side;
  eco: string;
  name: string;
  sans: string[];
}

/** Your accepted moves at one of your positions (standard UCI); the first is followed when building. */
export interface AcceptedEntry {
  key: PositionKey;
  moves: string[];
  source: 'introduced' | 'edited';
}

export interface RepertoireSettings {
  /** Coverage goal N: positions reached less often than 1 in N games are left out. */
  coverage: number;
  /** Opponent replies need at least this many in-band games from the position (§4.4). */
  minGames: number;
  /** Repertoire depth: after your `depth`-th move no replies are followed (§4.2; 1–15). */
  depth: number;
  /**
   * Advantage stop: after your move into a position where your expected score at your rating
   * (`practicalEstimate`) is at least this percentage and no covered reply refutes the move, no
   * replies are followed from it (§4.2). Above 100 it never applies.
   */
  advantageStop: number;
}

/** Why no replies are followed after a card's move. */
export type LineStop = 'depth' | 'advantage';

/** A position where you are to move, with the move you play there. */
export interface Card {
  key: PositionKey;
  side: Side;
  /** Standard UCI; the first is the one followed. */
  accepted: string[];
  reason: MoveReason;
  reach: number;
  /** The layer (ply from the start) at which the position entered the tree. */
  ply: number;
  /** From the start: at each position, the parent move contributing the most reach. */
  path: { uci: string; san: string }[];
  /**
   * The deepest ECO name on `path`, the card's own position included; '' when none is named (an
   * empty ECO name counts as none).
   */
  name: string;
  /**
   * Scope owner: the smallest pick id whose scope reaches the card. The pick whose line set the
   * move, if any, is `reason.pickId`.
   */
  pickId: number;
  /**
   * Set when no replies are followed after this card's move: `'advantage'` when the move delivers
   * checkmate, or when no ECO theory continues after it and `practicalEstimate` on the position
   * stops the line; else `'depth'` when this is your `depth`-th move. After a transposition into a
   * position first reached at an earlier ply, both are judged there: by the move that first reached
   * it, with its ply and reach.
   */
  stop?: LineStop;
}

export interface ParentEdge {
  from: PositionKey;
  uci: string;
  san: string;
}

/** Reach and in-tree parent moves of every position in one side's tree. */
export interface SideTree {
  reach: ReadonlyMap<PositionKey, number>;
  parents: ReadonlyMap<PositionKey, ParentEdge[]>;
}

/**
 * A pick whose line has a move at one of your cards that is not among the card's accepted moves.
 * `kept` says what decided the card's move: an earlier pick, or an accepted entry (a learned or
 * edited move). The move you play there is the card's `reason` (`accepted[0]`).
 */
export interface Conflict {
  /** The pick whose move at `key` is not played. */
  pickId: number;
  key: PositionKey;
  kept: { pickId: number } | 'accepted';
}

export interface Repertoire {
  /** White and Black cards in one map: a card's key has its side to move, so the two never share a key. */
  cards: ReadonlyMap<PositionKey, Card>;
  sides: Readonly<Record<Side, SideTree>>;
  conflicts: Conflict[];
}

/** Reach is computed layer by layer up to this ply (DIRECTIVES.md §4.3). */
export const PLY_CAP = 30;

/** The largest repertoire depth, in your moves (DIRECTIVES.md §4.2). */
const MAX_DEPTH = 15;

interface LineMove {
  uci: string;
  san: string;
  to: PositionKey;
}

interface PickLine {
  pick: Pick;
  /** keys[i] is the position before moves[i]; keys[0] is the start. */
  keys: PositionKey[];
  moves: LineMove[];
  /** Index in `keys` where the scope opens: your first turn on the line, or the line's end. */
  openAt: number;
}

interface Choice {
  accepted: string[];
  reason: MoveReason;
  /** The move comes from an accepted entry. */
  fromEntry?: true;
  to?: PositionKey;
}

interface Arrival extends ParentEdge {
  /** Parent reach × move probability. */
  weight: number;
}

/** Replays a pick's SAN moves (standard UCI, canonical SAN); stops at the first move that does not replay. */
function pickLine(pick: Pick): PickLine {
  const pos = Chess.default();
  const keys = [positionKey(pos)];
  const moves: LineMove[] = [];
  for (const san of pick.sans) {
    const move = parseSanLenient(pos, san);
    if (!move) break;
    const uci = standardUci(pos, move);
    const canonical = makeSan(pos, move);
    pos.play(move);
    const to = positionKey(pos);
    moves.push({ uci, san: canonical, to });
    keys.push(to);
  }
  let openAt = keys.findIndex((k, i) => i < moves.length && sideToMove(k) === pick.side);
  if (openAt < 0) openAt = moves.length;
  return { pick, keys, moves, openAt };
}

/** A pick's line move at each of its side's positions on the line (the first time the line passes there). */
function lineMovesOf(pick: Pick): Map<PositionKey, string> {
  const line = pickLine(pick);
  const out = new Map<PositionKey, string>();
  line.moves.forEach((move, i) => {
    const k = line.keys[i]!;
    if (sideToMove(k) === pick.side && !out.has(k)) out.set(k, move.uci);
  });
  return out;
}

/**
 * The accepted entries that give way when `removed` is taken out of your picks (DIRECTIVES.md §4.2,
 * 1.17): an `introduced` entry whose first move is the removed pick's line move there switches to the
 * line move of the first remaining pick (by id, same side) that has a different line move there. An
 * `edited` entry, your own choice, never switches. Returns the replacement entries by position.
 */
export function pickRemovalSwitches(
  removed: Pick,
  remaining: readonly Pick[],
  accepted: ReadonlyMap<PositionKey, AcceptedEntry>,
): Map<PositionKey, AcceptedEntry> {
  const out = new Map<PositionKey, AcceptedEntry>();
  const removedMoves = lineMovesOf(removed);
  const others = remaining
    .filter((p) => p.side === removed.side && p.id !== removed.id)
    .sort((a, b) => a.id - b.id)
    .map(lineMovesOf);
  for (const [key, uci] of removedMoves) {
    const entry = accepted.get(key);
    if (!entry || entry.source !== 'introduced' || entry.moves[0] !== uci) continue;
    const next = others.map((m) => m.get(key)).find((m) => m !== undefined);
    if (next === undefined || next === uci) continue;
    out.set(key, { key, moves: [next], source: 'introduced' });
  }
  return out;
}

/** Plays a UCI move from a key; `undefined` when the key or the move is not valid. */
export function playFromKey(key: PositionKey, uci: string): LineMove | undefined {
  const setup = parseFen(key);
  if (setup.isErr) return undefined;
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return undefined;
  const std = normaliseUci(pos.value, uci);
  if (!std) return undefined;
  const move = normalizeMove(pos.value, parseUci(std)!);
  const san = makeSan(pos.value, move);
  pos.value.play(move);
  return { uci: std, san, to: positionKey(pos.value) };
}

/**
 * The opponent replies from `key` that the repertoire would follow when `key` has reach `reach`
 * (DIRECTIVES.md §4.2–4.4, §5.1): none when the position's replies have fewer than `minGames`
 * games in all; else each reply whose reach, `reach × games / Σ games`, is at least `1 / coverage`.
 * The same rule as `buildRepertoire`, for one position (no transpositions summed). Standard UCI.
 */
export function coveredReplies(
  data: OpeningData,
  key: PositionKey,
  reach: number,
  settings: Readonly<{ coverage: number; minGames: number }>,
): Set<string> {
  const moves = data.positions.get(key)?.moves ?? [];
  const total = moves.reduce((sum, m) => sum + m.games, 0);
  if (total === 0 || total < settings.minGames) return new Set();
  const goal = 1 / settings.coverage;
  return new Set(moves.filter((m) => m.games > 0 && (reach * m.games) / total >= goal).map((m) => m.uci));
}

/** The accepted moves legal at `key`, in standard UCI (e1h1 becomes e1g1), without repeats. */
function legalAccepted(key: PositionKey, moves: readonly string[]): string[] {
  const setup = parseFen(key);
  if (setup.isErr) return [];
  const pos = Chess.fromSetup(setup.value);
  if (pos.isErr) return [];
  const legal: string[] = [];
  for (const uci of moves) {
    const std = normaliseUci(pos.value, uci);
    if (std && !legal.includes(std)) legal.push(std);
  }
  return legal;
}

/** A reason for a move that is not chosen by the Practical rule, with the bundle's numbers for it. */
function statedReason(
  data: OpeningData,
  key: PositionKey,
  uci: string,
  rule: 'pick' | 'edited' | 'introduced',
  fallbackSan?: string,
  pickId?: number,
): { reason: MoveReason; to?: PositionKey } {
  const owner = pickId !== undefined ? { pickId } : {};
  const position = data.positions.get(key);
  const stat = position?.moves.find((m) => m.uci === uci);
  if (position && stat) {
    const total = position.moves.reduce((sum, m) => sum + m.games, 0);
    const evaluation = data.positions.get(stat.to)?.evaluation ?? terminalEvaluation(stat.to);
    return {
      reason: {
        uci,
        san: stat.san,
        games: stat.games,
        share: total > 0 ? stat.games / total : 0,
        ...(evaluation ? { evaluation } : {}),
        rule,
        ...owner,
      },
      to: stat.to,
    };
  }
  const played = playFromKey(key, uci);
  const reason: MoveReason = { uci, san: played?.san ?? fallbackSan ?? uci, games: 0, share: 0, rule, ...owner };
  return played ? { reason, to: played.to } : { reason };
}

/** Your move number at a card on ply `ply` (the start is ply 0): ⌊ply / 2⌋ + 1. */
function moveNumber(ply: number): number {
  return Math.floor(ply / 2) + 1;
}

/**
 * Why no replies are followed after your move at ply `ply` into `to` (§4.2): the advantage stop
 * when `advantage` says so for `to`, else the depth stop at your `depth`-th move, else none.
 */
function lineStop(
  settings: RepertoireSettings,
  ply: number,
  to: PositionKey | undefined,
  advantage: (to: PositionKey) => boolean,
): LineStop | undefined {
  if (to !== undefined && advantage(to)) return 'advantage';
  if (moveNumber(ply) >= settings.depth) return 'depth';
  return undefined;
}

function compareUci(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Builds the repertoire from your picks (DIRECTIVES.md §4.2–4.4), separately for each side.
 *
 * A pick's scope: from the start, only the line's moves are followed while it is the opponent's
 * turn; it opens at your first turn on the line (or where the line ends). From an open position,
 * every opponent reply is followed. Your move at a position: the first legal `accepted` move
 * (standard UCI), else the move of the earliest pick (by id) whose line goes on from the position,
 * else the Practical move. Picks none of whose moves replay are ignored.
 *
 * Reach is summed layer by layer (ply) up to ply 30: your move carries the full reach, an
 * opponent move `games / Σ games` of the position's moves, and only from positions with
 * Σ ≥ `minGames`. Positions below `1 / coverage` are dropped; a move into a position already
 * in the tree at an earlier ply is ignored (no cycles).
 *
 * Where a line stops (§4.2): no replies are followed after your `depth`-th move, nor from a
 * position after your move where you deliver checkmate, or where no ECO theory continues and
 * `practicalEstimate` stops the line (judged with the position's ply and reach in the tree, and the
 * pinned model for the bundle's `meta` band and time control; with no such model only checkmate
 * stops). That position stays in the tree, and the card whose move reaches it carries the `stop`.
 *
 * Throws a `RangeError` when `depth` is not a whole number from 1 to 15, or `advantageStop` is NaN.
 */
export function buildRepertoire(
  data: OpeningData,
  eco: EcoGraph,
  picks: readonly Pick[],
  accepted: ReadonlyMap<PositionKey, AcceptedEntry>,
  settings: RepertoireSettings,
): Repertoire {
  if (!Number.isInteger(settings.depth) || settings.depth < 1 || settings.depth > MAX_DEPTH) {
    throw new RangeError(`depth must be a whole number from 1 to ${MAX_DEPTH}, got ${settings.depth}`);
  }
  if (Number.isNaN(settings.advantageStop)) throw new RangeError('advantageStop must be a number, got NaN');
  const ordered = [...picks].sort((a, b) => a.id - b.id);
  const cards = new Map<PositionKey, Card>();
  const conflicts: Conflict[] = [];
  const sides = {} as Record<Side, SideTree>;
  for (const side of ['white', 'black'] as const) {
    // A pick none of whose moves replays has no scope and is ignored.
    const lines = ordered
      .filter((p) => p.side === side)
      .map(pickLine)
      .filter((l) => l.moves.length > 0);
    sides[side] = buildSide(data, eco, side, lines, accepted, settings, cards, conflicts);
  }
  return { cards, sides, conflicts };
}

function buildSide(
  data: OpeningData,
  eco: EcoGraph,
  side: Side,
  lines: readonly PickLine[],
  accepted: ReadonlyMap<PositionKey, AcceptedEntry>,
  settings: RepertoireSettings,
  cards: Map<PositionKey, Card>,
  conflicts: Conflict[],
): SideTree {
  const reach = new Map<PositionKey, number>();
  const arrivals = new Map<PositionKey, Arrival[]>();
  if (lines.length === 0) return { reach, parents: arrivals };

  const goal = 1 / settings.coverage;
  const lineById = new Map(lines.map((l) => [l.pick.id, l]));
  const plyOf = new Map<PositionKey, number>();
  /** Picks whose scope is open at a position. */
  const open = new Map<PositionKey, Set<number>>();
  /** Picks still on their line before the scope opens: pick id → index of the position in its line. */
  const before = new Map<PositionKey, Map<number, number>>();

  // Your positions on each pick's line, with the line's move there (first pick by id first).
  const lineMoves = new Map<PositionKey, { pickId: number; move: LineMove }[]>();
  for (const line of lines) {
    const seen = new Set<PositionKey>();
    line.moves.forEach((move, i) => {
      const k = line.keys[i]!;
      if (sideToMove(k) !== side || seen.has(k)) return;
      seen.add(k);
      const list = lineMoves.get(k) ?? lineMoves.set(k, []).get(k)!;
      list.push({ pickId: line.pick.id, move });
    });
  }

  // The advantage stop at a position after your move, judged once with its ply and reach (both
  // final once the position is in the tree). Off above 100%. A checkmate you deliver always stops;
  // otherwise never while ECO theory continues after the position (book first), nor without a
  // pinned model for the bundle (DIRECTIVES.md 1.6).
  const model: PracticalModel | undefined = practicalModelFor(data.meta);
  const advantages = new Map<PositionKey, boolean>();
  const advantage = (to: PositionKey): boolean => {
    if (settings.advantageStop > 100) return false;
    const known = advantages.get(to);
    if (known !== undefined) return known;
    const ply = plyOf.get(to);
    let stops: boolean;
    if (terminalEvaluation(to)?.mate !== undefined) stops = true;
    else if (!model || (eco.nodes.get(to)?.edges.length ?? 0) > 0) stops = false;
    // Every position after one of your moves is in the tree (see the card loop below).
    else stops = ply !== undefined && practicalEstimate(data, model, side, to, ply, reach.get(to)!, settings).stops;
    advantages.set(to, stops);
    return stops;
  };

  const choices = new Map<PositionKey, Choice | undefined>();
  const choose = (key: PositionKey): Choice | undefined => {
    if (choices.has(key)) return choices.get(key);
    let choice: Choice | undefined;
    const entry = accepted.get(key);
    const legal = entry ? legalAccepted(key, entry.moves) : [];
    const onLine = lineMoves.get(key)?.[0];
    if (entry && legal.length > 0) {
      const { reason, to } = statedReason(data, key, legal[0]!, entry.source);
      choice = { accepted: legal, reason, fromEntry: true, ...(to ? { to } : {}) };
    } else if (onLine) {
      const { reason } = statedReason(data, key, onLine.move.uci, 'pick', onLine.move.san, onLine.pickId);
      choice = { accepted: [onLine.move.uci], reason, to: onLine.move.to };
    } else {
      const reason = practicalMove(data, key);
      const to = reason && data.positions.get(key)!.moves.find((m) => m.uci === reason.uci)!.to;
      choice = reason && { accepted: [reason.uci], reason, ...(to ? { to } : {}) };
    }
    choices.set(key, choice);
    return choice;
  };

  const start = lines[0]!.keys[0]!;
  reach.set(start, 1);
  plyOf.set(start, 0);
  for (const line of lines) {
    if (line.openAt === 0) addTo(open, start, line.pick.id);
    else setIn(before, start, line.pick.id, 0);
  }

  let layer = [start];
  for (let ply = 0; ply < PLY_CAP && layer.length > 0; ply++) {
    const sums = new Map<PositionKey, number>();
    const incoming = new Map<PositionKey, Arrival[]>();
    const nextOpen = new Map<PositionKey, Set<number>>();
    const nextBefore = new Map<PositionKey, Map<number, number>>();

    const arrive = (
      from: PositionKey,
      move: LineMove,
      weight: number,
      openIds: ReadonlySet<number> | undefined,
      advancing: readonly [pickId: number, index: number][],
    ) => {
      if (reach.has(move.to)) return; // reached at an earlier ply
      sums.set(move.to, (sums.get(move.to) ?? 0) + weight);
      const list = incoming.get(move.to) ?? incoming.set(move.to, []).get(move.to)!;
      list.push({ from, uci: move.uci, san: move.san, weight });
      for (const id of openIds ?? []) addTo(nextOpen, move.to, id);
      for (const [id, index] of advancing) {
        if (index + 1 >= lineById.get(id)!.openAt) addTo(nextOpen, move.to, id);
        else setIn(nextBefore, move.to, id, index + 1);
      }
    };

    for (const key of layer) {
      const r = reach.get(key)!;
      if (sideToMove(key) === side) {
        const choice = choose(key);
        if (!choice?.to) continue;
        arrive(key, { uci: choice.reason.uci, san: choice.reason.san, to: choice.to }, r, open.get(key), []);
        continue;
      }
      // Past the start, an opponent position in layer `ply` is reached by your moves at `ply - 1`.
      if (ply > 0 && lineStop(settings, ply - 1, key, advantage)) continue;
      const position = data.positions.get(key);
      if (!position) continue;
      const total = position.moves.reduce((sum, m) => sum + m.games, 0);
      if (total === 0 || total < settings.minGames) continue;
      const openIds = open.get(key);
      const isOpen = (openIds?.size ?? 0) > 0;
      const onLine = new Map<string, [number, number][]>();
      for (const [id, index] of before.get(key) ?? []) {
        const uci = lineById.get(id)!.moves[index]!.uci;
        (onLine.get(uci) ?? onLine.set(uci, []).get(uci)!).push([id, index]);
      }
      for (const move of position.moves) {
        const advancing = onLine.get(move.uci) ?? [];
        if (move.games === 0 || (!isOpen && advancing.length === 0)) continue;
        arrive(key, move, (r * move.games) / total, openIds, advancing);
      }
    }

    const next: PositionKey[] = [];
    for (const [key, sum] of sums) {
      if (sum < goal) continue;
      reach.set(key, sum);
      plyOf.set(key, ply + 1);
      arrivals.set(key, incoming.get(key)!);
      const o = nextOpen.get(key);
      if (o) open.set(key, o);
      const b = nextBefore.get(key);
      if (b) before.set(key, b);
      next.push(key);
    }
    layer = next;
  }

  // The parent edge contributing the most reach: most weight, then smaller uci, then smaller key.
  const bestParent = (key: PositionKey): Arrival | undefined => {
    let best: Arrival | undefined;
    for (const a of arrivals.get(key) ?? []) {
      if (
        !best ||
        a.weight > best.weight ||
        (a.weight === best.weight && (compareUci(a.uci, best.uci) || compareUci(a.from, best.from)) < 0)
      ) {
        best = a;
      }
    }
    return best;
  };
  const paths = new Map<PositionKey, { uci: string; san: string }[]>();
  const pathTo = (key: PositionKey): { uci: string; san: string }[] => {
    const known = paths.get(key);
    if (known) return known;
    const parent = bestParent(key);
    const path = parent ? [...pathTo(parent.from), { uci: parent.uci, san: parent.san }] : [];
    paths.set(key, path);
    return path;
  };
  // The deepest name on the path: the ECO name ending here, else the name at the path's parent.
  const ecoName = ecoNameAt(eco);
  const names = new Map<PositionKey, string>();
  const nameAt = (key: PositionKey): string => {
    const known = names.get(key);
    if (known !== undefined) return known;
    const parent = bestParent(key);
    const name = ecoName(key) ?? (parent ? nameAt(parent.from) : '');
    names.set(key, name);
    return name;
  };

  for (const [key, r] of reach) {
    if (sideToMove(key) !== side) continue;
    const choice = choose(key);
    if (!choice) continue;
    const scope = open.get(key);
    const ply = plyOf.get(key)!;
    // A move into a position that entered the tree at an earlier ply: the stop there is the one
    // judged at that ply, where its replies were (or were not) followed. Your move carries the
    // card's full reach, so its position is always in the tree (the depth limit ends every line
    // before the ply cap).
    const targetPly = choice.to !== undefined ? plyOf.get(choice.to) : undefined;
    const stop = lineStop(settings, targetPly !== undefined ? targetPly - 1 : ply, choice.to, advantage);
    cards.set(key, {
      key,
      side,
      accepted: choice.accepted,
      reason: choice.reason,
      reach: r,
      ply,
      path: pathTo(key),
      name: nameAt(key),
      pickId: scope && scope.size > 0 ? Math.min(...scope) : lines[0]!.pick.id,
      ...(stop ? { stop } : {}),
    });
    // With a line move here and no accepted entry, the move came from the earliest such pick.
    for (const { pickId, move } of lineMoves.get(key) ?? []) {
      if (choice.accepted.includes(move.uci)) continue;
      conflicts.push({ pickId, key, kept: choice.fromEntry ? 'accepted' : { pickId: choice.reason.pickId! } });
    }
  }

  const parents = new Map<PositionKey, ParentEdge[]>();
  for (const [key, list] of arrivals) parents.set(key, list.map(({ from, uci, san }) => ({ from, uci, san })));
  return { reach, parents };
}

function addTo(map: Map<PositionKey, Set<number>>, key: PositionKey, id: number): void {
  (map.get(key) ?? map.set(key, new Set()).get(key)!).add(id);
}

function setIn(map: Map<PositionKey, Map<number, number>>, key: PositionKey, id: number, index: number): void {
  (map.get(key) ?? map.set(key, new Map()).get(key)!).set(id, index);
}
