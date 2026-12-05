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
  /**
   * The deepest ECO name among the lesson's card positions and the positions after their moves,
   * else the first card's `name` ('' at the start position: the UI shows "Starting position").
   */
  name: string;
  /** Your cards in line order. */
  cards: PositionKey[];
  /** The first card's reach. */
  reach: number;
}

/** Lesson length when the user has not set one: 6 of your moves (§5.3). */
export const DEFAULT_LESSON_LENGTH = 6;
/** The longest lesson length the user can set. */
export const MAX_LESSON_LENGTH = 12;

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
 * ancestor is in another lesson, and follows from each card its child card (on the path tree) with
 * the most reach; on a tie, the one reached by the smaller reply (uci). It ends after
 * `lessonLength` cards, or at a card with no child card: no reply to its move is above the coverage
 * goal, or its move stops the line (`Card.stop`: depth or advantage, §4.2). Names do not end
 * lessons. Every child card that the line does not follow starts a lesson of its own.
 *
 * `nameAt` gives the name of the ECO line ending at a position, if any ('' counts as none). A
 * lesson is named by the deepest name among its cards' positions and the positions after their
 * moves, else by its first card's `name`.
 *
 * Order: reach descending, then id; then each lesson that would come before the lesson holding its
 * first card's parent card is moved to just after that lesson (lessons moved behind the same lesson
 * keep their order, and a lesson moved behind a moved lesson comes right after it).
 *
 * Throws a RangeError unless `lessonLength` is a whole number from 1 to `MAX_LESSON_LENGTH`.
 */
export function splitLessons(
  rep: Repertoire,
  nameAt: (key: PositionKey) => string | undefined,
  lessonLength: number,
): Lesson[] {
  if (!Number.isInteger(lessonLength) || lessonLength < 1 || lessonLength > MAX_LESSON_LENGTH) {
    throw new RangeError(`lessonLength must be a whole number from 1 to ${MAX_LESSON_LENGTH}, got ${lessonLength}`);
  }
  const lessons: Lesson[] = [];
  /** Lesson id → id of the lesson holding its first card's parent card. */
  const parentLesson = new Map<string, string>();
  for (const side of ['white', 'black'] as const) {
    const starts: { node: Node; parent?: string }[] = cardTree(rep, side).map((node) => ({ node }));
    for (let head = 0; head < starts.length; head++) {
      const { node: first, parent } = starts[head]!;
      const id = `${side}:${first.card.key}`;
      if (parent !== undefined) parentLesson.set(id, parent);
      const line = [first];
      for (let node = first; line.length < lessonLength; ) {
        const next = mostReached(node.children);
        if (!next) break;
        line.push(next);
        node = next;
      }
      for (const node of line) {
        for (const child of node.children) if (!line.includes(child)) starts.push({ node: child, parent: id });
      }

      const met = line.flatMap((n) => [nameAt(n.card.key), nameAt(n.after)]).filter((n): n is string => !!n);
      lessons.push({
        id,
        side,
        name: met.at(-1) ?? first.card.name,
        cards: line.map((n) => n.card.key),
        reach: first.card.reach,
      });
    }
  }
  lessons.sort((a, b) => b.reach - a.reach || compare(a.id, b.id));

  const ordered: Lesson[] = [];
  const placed = new Set<string>();
  const waiting = new Map<string, Lesson[]>();
  const place = (lesson: Lesson): void => {
    ordered.push(lesson);
    placed.add(lesson.id);
    const held = waiting.get(lesson.id);
    waiting.delete(lesson.id);
    for (const next of held ?? []) place(next);
  };
  for (const lesson of lessons) {
    const parent = parentLesson.get(lesson.id);
    if (parent === undefined || placed.has(parent)) place(lesson);
    else push(waiting, parent, lesson);
  }
  return ordered;
}

/**
 * The child with the most reach; ties: the smaller reply (uci). Children of one card all follow
 * its move, so they differ by the reply and the reply decides every tie.
 */
function mostReached(children: readonly Node[]): Node | undefined {
  let best: Node | undefined;
  for (const node of children) {
    const c = node.card;
    const b = best?.card;
    if (!b || c.reach > b.reach || (c.reach === b.reach && compare(c.path.at(-1)!.uci, b.path.at(-1)!.uci) < 0)) {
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

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
