import { Chess, normalizeMove } from 'chessops/chess';
import { parseUci } from 'chessops/util';
import type { Side } from './opening-data';
import { positionKey, type PositionKey } from './position-key';
import type { Card, Repertoire } from './repertoire';

/** A run of your cards along one line, learned together (DIRECTIVES.md §5.3, D8). */
export interface Lesson {
  /** `${side}:${first card's key}`. */
  id: string;
  side: Side;
  /** The deepest ECO name met in the lesson, else the first card's `name` ('' at the start position). */
  name: string;
  /** Your cards in line order. */
  cards: PositionKey[];
  /** The first card's reach. */
  reach: number;
}

/** A lesson holds at most this many of your moves (§5.3). */
export const LESSON_CAP = 6;

interface Node {
  card: Card;
  /** The position after the card's first accepted move. */
  after: PositionKey;
  /** Cards whose nearest card ancestor on `path` is this one. */
  children: Node[];
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Splits the repertoire into lessons (DIRECTIVES.md §5.3 "Where a lesson ends").
 *
 * A lesson starts at a card with no card ancestor on its path, or at a card whose nearest card
 * ancestor is in another lesson, and follows from each card the following card (its child on the
 * path tree) with the most reach. It ends after card c when:
 * 1. the position after c's move, or the position after the reply that follows on the line (the
 *    next card), has a name: the end of an ECO line;
 * 2. no reply to c's move is above the coverage goal: c has no child card;
 * 3. it holds 6 cards.
 * Every child card that the line does not follow starts a lesson of its own.
 *
 * `nameAt` gives the name of the ECO line ending at a position, if any. Lessons are ordered by
 * reach (descending), then id.
 */
export function splitLessons(rep: Repertoire, nameAt: (key: PositionKey) => string | undefined): Lesson[] {
  const lessons: Lesson[] = [];
  for (const side of ['white', 'black'] as const) {
    const roots = cardTree(rep, side);
    const starts = [...roots];
    for (let head = 0; head < starts.length; head++) {
      const first = starts[head]!;
      const line = [first];
      for (let node = first; line.length < LESSON_CAP && !nameAt(node.after); ) {
        const next = mostReached(node.children);
        if (!next || nameAt(next.card.key)) break;
        line.push(next);
        node = next;
      }
      for (const node of line) for (const child of node.children) if (!line.includes(child)) starts.push(child);

      const met = line.flatMap((n) => [nameAt(n.card.key), nameAt(n.after)]).filter((n): n is string => !!n);
      lessons.push({
        id: `${side}:${first.card.key}`,
        side,
        name: met.at(-1) ?? first.card.name,
        cards: line.map((n) => n.card.key),
        reach: first.card.reach,
      });
    }
  }
  return lessons.sort((a, b) => b.reach - a.reach || compare(a.id, b.id));
}

/** The child with the most reach; ties: the smaller reply (uci), then the smaller key. */
function mostReached(children: readonly Node[]): Node | undefined {
  let best: Node | undefined;
  for (const node of children) {
    const c = node.card;
    const b = best?.card;
    if (
      !b ||
      c.reach > b.reach ||
      (c.reach === b.reach && (compare(c.path.at(-1)!.uci, b.path.at(-1)!.uci) || compare(c.key, b.key)) < 0)
    ) {
      best = node;
    }
  }
  return best;
}

/**
 * The side's cards as a tree: a card's parent is the nearest card before it on its `path`
 * (on a path, each of your positions is a card and the move played there is its `accepted[0]`).
 * Returns the roots, in order of ply then key; children are in order of ply then key too.
 */
function cardTree(rep: Repertoire, side: Side): Node[] {
  const cards = [...rep.cards.values()]
    .filter((c) => c.side === side)
    .sort((a, b) => a.ply - b.ply || compare(a.key, b.key));
  const nodes = new Map<PositionKey, Node>();
  const roots: Node[] = [];
  for (const card of cards) {
    const keys = keysAlong(card);
    let parent: Node | undefined;
    for (let i = keys.length - 3; i >= 0 && !parent; i--) parent = nodes.get(keys[i]!);
    const node: Node = { card, after: keys.at(-1)!, children: [] };
    nodes.set(card.key, node);
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}

/** Keys of the positions on the card's path, the card's own, then the one after its first accepted move. */
function keysAlong(card: Card): PositionKey[] {
  const pos = Chess.default();
  const keys = [positionKey(pos)];
  for (const uci of [...card.path.map((m) => m.uci), card.accepted[0]!]) {
    pos.play(normalizeMove(pos, parseUci(uci)!));
    keys.push(positionKey(pos));
  }
  return keys;
}
