import {
  buildRepertoire,
  compareCards,
  droppedCards,
  ecoNameAt,
  nameLabel,
  pickRemovalSwitches,
  splitLessons,
  type AcceptedEntry,
  type Card,
  type Conflict,
  type EcoGraph,
  type Lesson,
  type OpeningData,
  type Pick,
  type PositionKey,
  type Repertoire,
  type Side,
} from '@opening-trainer/core';
import { Chess, normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { liveQuery } from 'dexie';
import { useEffect, useMemo, useState } from 'react';
import { db, type StoredAccepted } from './db';
import { repertoireSettings, withDefaults, type Settings } from './settings';

/** Stores a pick; returns its id. */
export async function addPick(p: Omit<Pick, 'id'>): Promise<number> {
  return db.picks.add({ side: p.side, eco: p.eco, name: p.name, sans: [...p.sans] });
}

/**
 * Removes a pick (DIRECTIVES.md 1.17 §4.2): its `picks` row, and in the same transaction the learned
 * moves that came only from it switch to the remaining picks' moves (core `pickRemovalSwitches`),
 * stored at `ts` so the switched cards are shown once with their new move. The review log stays,
 * and so do the other accepted moves, so adding the same pick again brings back the cards that did
 * not switch, with their history.
 */
export async function removePick(id: number, ts: number): Promise<void> {
  await db.transaction('rw', db.picks, db.repertoire, async () => {
    const picks = await db.picks.toArray();
    const removed = picks.find((p) => p.id === id);
    if (!removed) return;
    const accepted = new Map((await db.repertoire.toArray()).map((e): [PositionKey, StoredAccepted] => [e.key, e]));
    const switches = pickRemovalSwitches(removed, picks.filter((p) => p.id !== id), accepted);
    await db.picks.delete(id);
    await db.repertoire.bulkPut([...switches.values()].map((e) => ({ ...e, ts })));
  });
}

/**
 * Sets the accepted moves (standard UCI) at one of your positions, replacing any earlier entry,
 * except that an introduction never replaces a move you chose yourself (source `edited`): your
 * choice stays "Your choice" even when a drill session that started before it introduces the card
 * (Task 12 review, Review Focus 5). Throws a `RangeError` for an empty list: a card keeps at least
 * one accepted move.
 */
export async function setAccepted(
  key: PositionKey,
  moves: string[],
  source: 'introduced' | 'edited',
  ts: number,
): Promise<void> {
  if (moves.length === 0) throw new RangeError('a card needs at least one accepted move');
  await db.transaction('rw', db.repertoire, async () => {
    if (source === 'introduced' && (await db.repertoire.get(key))?.source === 'edited') return;
    await db.repertoire.put({ key, moves: [...moves], source, ts });
  });
}

/** A change to the accepted moves at one of your positions, from the line builder. */
export type AcceptedChange =
  /** "Make this my move": the followed move; alone when it was not accepted, else first of the others. */
  | { kind: 'make'; uci: string }
  /** "Also accept": appended once. */
  | { kind: 'add'; uci: string }
  /** "Remove": never the last accepted move. */
  | { kind: 'remove'; uci: string };

/** The accepted moves after `change`; throws a `RangeError` when it would leave none. */
export function editedMoves(moves: readonly string[], change: AcceptedChange): string[] {
  let next: string[];
  switch (change.kind) {
    case 'make':
      next = moves.includes(change.uci) ? [change.uci, ...moves.filter((m) => m !== change.uci)] : [change.uci];
      break;
    case 'add':
      next = moves.includes(change.uci) ? [...moves] : [...moves, change.uci];
      break;
    case 'remove':
      next = moves.filter((m) => m !== change.uci);
      break;
  }
  if (next.length === 0) throw new RangeError('a card needs at least one accepted move');
  return next;
}

/**
 * Applies `change` to the stored accepted moves at `key` (or to `fallback`, the card's moves, when
 * none are stored) and stores the result as your choice (source `edited`), reading and writing in
 * one transaction so quick edits never lose each other. Returns the stored moves; rejects with a
 * `RangeError`, storing nothing, when the change would leave no move.
 */
export async function editAccepted(
  key: PositionKey,
  change: AcceptedChange,
  fallback: readonly string[],
  ts: number,
): Promise<string[]> {
  return db.transaction('rw', db.repertoire, async () => {
    const stored = await db.repertoire.get(key);
    const moves = editedMoves(stored?.moves ?? fallback, change);
    await db.repertoire.put({ key, moves, source: 'edited', ts });
    return moves;
  });
}

/**
 * What the repertoire is built from: picks, accepted moves (with the time each was stored, so an
 * edited learned card can be shown once, DIRECTIVES.md 1.16) and settings, as stored.
 */
export interface Stored {
  picks: Pick[];
  accepted: Map<PositionKey, StoredAccepted>;
  settings: Settings;
}

/** Reads picks, accepted moves and settings (the defaults where none are stored). */
export async function readStored(): Promise<Stored> {
  const [picks, entries, settings] = await Promise.all([
    db.picks.toArray(),
    db.repertoire.toArray(),
    db.settings.get('settings'),
  ]);
  const accepted = new Map<PositionKey, StoredAccepted>();
  for (const { key, moves, source, ts } of entries) accepted.set(key, { key, moves, source, ts });
  return { picks, accepted, settings: withDefaults(settings) };
}

/** The repertoire from what is stored, split into lessons. */
export function buildView(
  data: OpeningData,
  eco: EcoGraph,
  stored: Stored,
): { rep: Repertoire; lessons: Lesson[] } {
  const rep = buildRepertoire(data, eco, stored.picks, stored.accepted, repertoireSettings(stored.settings));
  return { rep, lessons: splitLessons(rep, ecoNameAt(eco), stored.settings.lessonLength) };
}

/**
 * The learned cards (those with a state in `states`, e.g. from `replay` of the log) that would leave
 * the repertoire if the accepted moves at `key` became `moves` (core `droppedCards`).
 */
export function learnedDropped(
  data: OpeningData,
  eco: EcoGraph,
  view: Stored & { rep: Repertoire },
  states: ReadonlyMap<PositionKey, unknown>,
  key: PositionKey,
  moves: string[],
): PositionKey[] {
  const accepted = new Map<PositionKey, AcceptedEntry>(view.accepted);
  accepted.set(key, { key, moves, source: 'edited' });
  const after = buildRepertoire(data, eco, view.picks, accepted, repertoireSettings(view.settings));
  return droppedCards(view.rep, after).filter((k) => states.has(k));
}

/**
 * The learned cards (those with a state in `states`) that would leave the repertoire if the pick
 * `pickId` were removed, with the learned moves that came only from it switched to the remaining
 * picks' moves, as `removePick` does (DIRECTIVES.md 1.17 §4.2).
 */
export function pickDropped(
  data: OpeningData,
  eco: EcoGraph,
  view: Stored & { rep: Repertoire },
  states: ReadonlyMap<PositionKey, unknown>,
  pickId: number,
): PositionKey[] {
  const removed = view.picks.find((p) => p.id === pickId);
  if (!removed) return [];
  const picks = view.picks.filter((p) => p.id !== pickId);
  const accepted = new Map<PositionKey, AcceptedEntry>([
    ...view.accepted,
    ...pickRemovalSwitches(removed, picks, view.accepted),
  ]);
  const after = buildRepertoire(data, eco, picks, accepted, repertoireSettings(view.settings));
  return droppedCards(view.rep, after).filter((k) => states.has(k));
}

/** Whether a change of settings can change the cards: coverage goal, depth or advantage stop. */
export function changesCards(before: Settings, after: Settings): boolean {
  return before.coverage !== after.coverage || before.depth !== after.depth || before.advantageStop !== after.advantageStop;
}

/**
 * The learned cards (those with a state in `states`) that would leave the repertoire if the
 * settings became `next` (DIRECTIVES.md 1.15 §4.2): only the coverage goal, depth and advantage
 * stop change the cards.
 */
export function settingsDropped(
  data: OpeningData,
  eco: EcoGraph,
  view: Stored & { rep: Repertoire },
  states: ReadonlyMap<PositionKey, unknown>,
  next: Settings,
): PositionKey[] {
  if (!changesCards(view.settings, next)) return [];
  const after = buildRepertoire(data, eco, view.picks, view.accepted, repertoireSettings(next));
  return droppedCards(view.rep, after).filter((k) => states.has(k));
}

export interface RepertoireView extends Stored {
  data: OpeningData;
  rep: Repertoire;
  lessons: Lesson[];
}

/**
 * Calls `next` with what is stored, and again whenever picks, accepted moves or settings change
 * (Dexie liveQuery); calls `error` when they cannot be read. liveQuery drops a database that fails
 * to open (DatabaseClosedError), so the open is watched too. Returns a function that stops watching.
 */
export function watchStored(next: (stored: Stored) => void, error: (error: unknown) => void): () => void {
  let stopped = false;
  const subscription = liveQuery(readStored).subscribe({ next, error });
  db.open().catch((e: unknown) => {
    if (!stopped) error(e);
  });
  return () => {
    stopped = true;
    subscription.unsubscribe();
  };
}

/**
 * The repertoire, rebuilt whenever picks, accepted moves or settings change. `undefined` until the
 * stores are read; a failure to open or read them is thrown to the error boundary.
 */
export function useRepertoire(data: OpeningData, eco: EcoGraph): RepertoireView | undefined {
  const [state, setState] = useState<{ stored?: Stored; error?: unknown }>({});
  useEffect(
    () =>
      watchStored(
        (stored) => setState({ stored }),
        (error) => setState({ error }),
      ),
    [],
  );
  const stored = state.stored;
  const view = useMemo(() => stored && { ...stored, data, ...buildView(data, eco, stored) }, [stored, data, eco]);
  if (state.error !== undefined) throw state.error;
  return view;
}

/**
 * How many cards and lessons a pick adds: its cards are the card keys in `preview` that are not in
 * `current` (not counted by `pickId`), its lessons the lessons of `preview` holding any of them.
 */
export function candidateCounts(
  current: Repertoire,
  preview: Repertoire,
  previewLessons: readonly Lesson[],
): { cards: number; lessons: number } {
  const added = new Set<PositionKey>();
  for (const key of preview.cards.keys()) if (!current.cards.has(key)) added.add(key);
  const lessons = previewLessons.filter((l) => l.cards.some((k) => added.has(k))).length;
  return { cards: added.size, lessons };
}

export interface PickPreview {
  cards: number;
  lessons: number;
  /** The candidate pick's conflicts. */
  conflicts: Conflict[];
  /** The repertoire with the candidate added. */
  rep: Repertoire;
  /** The picks with the candidate added (it has the next id, so every stored pick comes first). */
  picks: Pick[];
}

/** The repertoire with a candidate pick added, and what the candidate adds to the current one. */
export function previewPick(data: OpeningData, eco: EcoGraph, current: RepertoireView, candidate: Omit<Pick, 'id'>): PickPreview {
  const id = current.picks.reduce((max, p) => Math.max(max, p.id), 0) + 1;
  const picks = [...current.picks, { ...candidate, sans: [...candidate.sans], id }];
  const { rep, lessons } = buildView(data, eco, { ...current, picks });
  return {
    ...candidateCounts(current.rep, rep, lessons),
    conflicts: rep.conflicts.filter((c) => c.pickId === id),
    rep,
    picks,
  };
}

/** True when a pick with the same side and moves is already stored. */
export function hasPick(picks: readonly Pick[], candidate: Omit<Pick, 'id'>): boolean {
  return picks.some((p) => p.side === candidate.side && p.sans.join(' ') === candidate.sans.join(' '));
}

/**
 * A conflict as text: "You already play {san} here ({what})", where {san} is the card's move and
 * {what} names the pick that set it, or says it is a learned move (or your choice, for an edited one).
 */
export function conflictText(c: Conflict, rep: Repertoire, picks: readonly Pick[]): string {
  const card = rep.cards.get(c.key);
  const san = card?.reason.san ?? '?';
  let what: string;
  if (c.kept === 'accepted') what = card?.reason.rule === 'edited' ? 'your choice' : 'learned move';
  else {
    const keptId = c.kept.pickId;
    const pick = picks.find((p) => p.id === keptId);
    what = pick ? nameLabel(pick.name) : 'an earlier pick';
  }
  return `You already play ${san} here (${what})`;
}

/** Moves from the start in move-number form, e.g. "1.e4 c5 2.Nf3"; the start position reads "Starting position". */
export function movesText(moves: readonly { san: string }[]): string {
  if (moves.length === 0) return 'Starting position';
  return moves.map((m, ply) => (ply % 2 === 0 ? `${ply / 2 + 1}.${m.san}` : m.san)).join(' ');
}

/** "1 card", "46 cards". */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** "{cards} cards in {lessons} lessons". */
export function cardsInLessons(cards: number, lessons: number): string {
  return `${count(cards, 'card')} in ${count(lessons, 'lesson')}`;
}

/** The side a screen opens on when the route names none: Black when every pick is Black, else White. */
export function defaultSide(picks: readonly Pick[]): Side {
  return picks.length > 0 && picks.every((p) => p.side === 'black') ? 'black' : 'white';
}

/** One side's cards in repertoire order. */
export function sideCards(rep: Repertoire, side: Side): Card[] {
  return [...rep.cards.values()].filter((c) => c.side === side).sort(compareCards);
}

/** The SAN of each accepted move at the card's position (the uci when it does not replay). */
export function acceptedSans(card: Card): string[] {
  const setup = parseFen(card.key);
  const pos = setup.isOk ? Chess.fromSetup(setup.value) : undefined;
  return card.accepted.map((uci) => {
    const move = parseUci(uci);
    if (!pos?.isOk || !move) return uci;
    const normal = normalizeMove(pos.value, move);
    return pos.value.isLegal(normal) ? makeSan(pos.value, normal) : uci;
  });
}
