import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import type { Card, Conflict, Lesson, LogEntry, OpeningData, Pick, PositionKey, Repertoire, Side } from '@opening-trainer/core';
import initSqlJs from 'sql.js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadBundle } from './bundle';
import { DrillSession } from '../drill';
import { appendLog, db } from './db';
import { loadEco, type EcoData } from './eco';
import {
  acceptedSans,
  addPick,
  buildView,
  candidateCounts,
  cardsInLessons,
  conflictText,
  defaultSide,
  editAccepted,
  editedMoves,
  learnedDropped,
  pickDropped,
  removePick,
  settingsDropped,
  changesCards,
  hasPick,
  movesText,
  previewPick,
  readStored,
  setAccepted,
  sideCards,
  watchStored,
  type RepertoireView,
} from './repertoire-store';
import { defaultSettings } from './settings';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' as PositionKey;
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -' as PositionKey;
const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -' as PositionKey;

function card(key: string, side: Side, path: { uci: string; san: string }[], uci: string, more: Partial<Card> = {}): Card {
  return {
    key: key as PositionKey,
    side,
    accepted: [uci],
    reason: { uci, san: uci, games: 0, share: 0, rule: 'practical' },
    reach: 1,
    ply: path.length,
    path,
    name: '',
    pickId: 1,
    ...more,
  };
}

function repertoire(cards: Card[], conflicts: Conflict[] = []): Repertoire {
  const empty = { reach: new Map(), parents: new Map() };
  return { cards: new Map(cards.map((c) => [c.key, c])), sides: { white: empty, black: empty }, conflicts };
}

function lesson(side: Side, keys: string[]): Lesson {
  return { id: `${side}:${keys[0]}`, side, name: '', cards: keys as PositionKey[], reach: 1 };
}

describe('candidateCounts', () => {
  it('counts the card keys not in the current repertoire and the lessons holding any of them', () => {
    const current = repertoire([card('a', 'white', [], 'e2e4'), card('b', 'white', [], 'd2d4')]);
    // 'b' is in both (its move changed: still not a new card); 'c' and 'd' are new.
    const preview = repertoire([
      card('a', 'white', [], 'e2e4'),
      card('b', 'white', [], 'c2c4'),
      card('c', 'white', [], 'g1f3'),
      card('d', 'white', [], 'b1c3'),
    ]);
    const lessons = [lesson('white', ['a', 'c']), lesson('white', ['b']), lesson('white', ['d'])];
    expect(candidateCounts(current, preview, lessons)).toEqual({ cards: 2, lessons: 2 });
  });

  it('counts nothing when the preview adds no card', () => {
    const rep = repertoire([card('a', 'white', [], 'e2e4')]);
    expect(candidateCounts(rep, rep, [lesson('white', ['a'])])).toEqual({ cards: 0, lessons: 0 });
  });
});

describe('conflictText', () => {
  const picks: Pick[] = [
    { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
    { id: 2, side: 'black', eco: 'C00', name: 'French Defense', sans: ['e4', 'e6'] },
  ];
  const kept = card(AFTER_E4, 'black', [{ uci: 'e2e4', san: 'e4' }], 'c7c5', {
    reason: { uci: 'c7c5', san: 'c5', games: 10, share: 0.3, rule: 'pick', pickId: 1 },
  });

  it('names the earlier pick that sets the move', () => {
    const c: Conflict = { pickId: 2, key: AFTER_E4, kept: { pickId: 1 } };
    expect(conflictText(c, repertoire([kept]), picks)).toBe('You already play c5 here (Sicilian Defense)');
  });

  it('says when a learned move sets it', () => {
    const learned = { ...kept, reason: { ...kept.reason, rule: 'introduced' as const } };
    const c: Conflict = { pickId: 2, key: AFTER_E4, kept: 'accepted' };
    expect(conflictText(c, repertoire([learned]), picks)).toBe('You already play c5 here (learned move)');
  });

  it('says when your own edited move sets it', () => {
    const edited = { ...kept, reason: { ...kept.reason, rule: 'edited' as const } };
    const c: Conflict = { pickId: 2, key: AFTER_E4, kept: 'accepted' };
    expect(conflictText(c, repertoire([edited]), picks)).toBe('You already play c5 here (your choice)');
  });
});

describe('text helpers', () => {
  it('writes moves with move numbers, and the start as "Starting position"', () => {
    expect(movesText([])).toBe('Starting position');
    expect(movesText([{ san: 'e4' }, { san: 'c5' }, { san: 'Nf3' }])).toBe('1.e4 c5 2.Nf3');
  });

  it('writes the card and lesson counts with singular forms', () => {
    expect(cardsInLessons(46, 24)).toBe('46 cards in 24 lessons');
    expect(cardsInLessons(1, 1)).toBe('1 card in 1 lesson');
    expect(cardsInLessons(0, 0)).toBe('0 cards in 0 lessons');
  });

  it('gives the SAN of each accepted move, castling written as the king move', () => {
    const castle = card('r3k2r/8/8/8/8/8/8/R3K2R w KQkq -', 'white', [], 'e1g1', { accepted: ['e1g1', 'e1c1', 'a1a8'] });
    expect(acceptedSans(castle)).toEqual(['O-O', 'O-O-O', 'Rxa8+']);
  });

  it('finds a stored pick with the same side and moves', () => {
    const picks: Pick[] = [{ id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] }];
    expect(hasPick(picks, { side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] })).toBe(true);
    expect(hasPick(picks, { side: 'white', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] })).toBe(false);
  });
});

describe('sideCards', () => {
  it('lists one side in repertoire order: a line before the lines it leads to', () => {
    const e4 = { uci: 'e2e4', san: 'e4' };
    const rep = repertoire([
      card(AFTER_D4, 'black', [{ uci: 'd2d4', san: 'd4' }], 'g8f6'),
      card('x', 'black', [e4, { uci: 'c7c5', san: 'c5' }, { uci: 'g1f3', san: 'Nf3' }], 'd7d6'),
      card(AFTER_E4, 'black', [e4], 'c7c5'),
      card(START, 'white', [], 'e2e4'),
    ]);
    expect(sideCards(rep, 'black').map((c) => c.key)).toEqual([AFTER_D4, AFTER_E4, 'x']);
    expect(sideCards(rep, 'white').map((c) => c.key)).toEqual([START]);
  });
});

describe('stores', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('reads the default settings and no picks from empty stores', async () => {
    expect(await readStored()).toEqual({ picks: [], accepted: new Map(), settings: defaultSettings });
  });

  it('keeps picks with increasing ids', async () => {
    const first = await addPick({ side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] });
    const second = await addPick({ side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] });
    expect(second).toBeGreaterThan(first);
    expect((await readStored()).picks).toEqual([
      { id: first, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
      { id: second, side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] },
    ]);
  });

  it('replaces the accepted moves at a position', async () => {
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
    await setAccepted(AFTER_E4, ['e7e6', 'c7c5'], 'edited', 2000);
    expect((await readStored()).accepted).toEqual(
      new Map([[AFTER_E4, { key: AFTER_E4, moves: ['e7e6', 'c7c5'], source: 'edited', ts: 2000 }]]),
    );
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ ts: 2000 });
  });

  it('never lets an introduction replace a move you chose yourself', async () => {
    await setAccepted(AFTER_E4, ['e7e5'], 'edited', 1000);
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 2000);
    expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['e7e5'], source: 'edited', ts: 1000 });
    // Your own choice can still be changed.
    await setAccepted(AFTER_E4, ['e7e5', 'c7c5'], 'edited', 3000);
    expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['e7e5', 'c7c5'], source: 'edited', ts: 3000 });
  });

  it('refuses to store no accepted move', async () => {
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
    await expect(setAccepted(AFTER_E4, [], 'edited', 2000)).rejects.toThrow(RangeError);
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['c7c5'] });
  });

  it('edits from the card\'s moves when nothing is stored, as your choice', async () => {
    expect(await editAccepted(AFTER_E4, { kind: 'make', uci: 'e7e5' }, ['c7c5'], 1000)).toEqual(['e7e5']);
    expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['e7e5'], source: 'edited', ts: 1000 });
  });

  it('applies each change to the stored moves: make first, also accept, remove', async () => {
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
    await editAccepted(AFTER_E4, { kind: 'add', uci: 'e7e6' }, ['c7c5'], 2000);
    expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['c7c5', 'e7e6'], source: 'edited', ts: 2000 });
    await editAccepted(AFTER_E4, { kind: 'make', uci: 'e7e6' }, ['c7c5'], 3000);
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['e7e6', 'c7c5'] });
    await editAccepted(AFTER_E4, { kind: 'remove', uci: 'e7e6' }, ['c7c5'], 4000);
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['c7c5'], ts: 4000 });
    // Never the last move: the edit is refused and the stored move stays.
    await expect(editAccepted(AFTER_E4, { kind: 'remove', uci: 'c7c5' }, ['c7c5'], 5000)).rejects.toThrow(RangeError);
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['c7c5'], ts: 4000 });
  });

  it('keeps both of two quick edits', async () => {
    await Promise.all([
      editAccepted(AFTER_E4, { kind: 'add', uci: 'e7e6' }, ['c7c5'], 1000),
      editAccepted(AFTER_E4, { kind: 'add', uci: 'e7e5' }, ['c7c5'], 1001),
    ]);
    expect((await db.repertoire.get(AFTER_E4))?.moves).toEqual(['c7c5', 'e7e6', 'e7e5']);
  });

  it('removes a pick; with no remaining pick to switch to, the review log and the accepted moves stay (DIRECTIVES 1.16)', async () => {
    const sicilian = await addPick({ side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] });
    const kingsPawn = await addPick({ side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] });
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
    await appendLog({ v: 1, ts: 1000, cardKey: AFTER_E4, move: 'c7c5', grade: null, assisted: true, flags: ['introduced'], source: 'drill' });
    const log = await db.reviewLog.toArray();
    const accepted = await db.repertoire.toArray();
    await removePick(sicilian, 2000);
    expect((await readStored()).picks.map((p) => p.id)).toEqual([kingsPawn]);
    expect(await db.reviewLog.toArray()).toEqual(log);
    expect(await db.repertoire.toArray()).toEqual(accepted);
  });

  it('reads stored settings over the defaults', async () => {
    await db.settings.put({ ...defaultSettings, coverage: 200, id: 'settings' });
    expect((await readStored()).settings).toEqual({ ...defaultSettings, coverage: 200 });
  });
});

describe('watchStored', () => {
  it('reports what is stored, and again when it changes', async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    const seen: number[] = [];
    let changed!: () => void;
    const twice = new Promise<void>((resolve) => (changed = resolve));
    const stop = watchStored(
      (stored) => {
        seen.push(stored.picks.length);
        if (seen.length === 2) changed();
      },
      (error) => {
        throw error;
      },
    );
    await vi.waitFor(() => expect(seen).toEqual([0]));
    await addPick({ side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] });
    await twice;
    stop();
    expect(seen).toEqual([0, 1]);
  });

  it('reports a database that cannot be opened', async () => {
    db.close();
    const open = vi.spyOn(db, 'open').mockRejectedValue(new Error('IndexedDB is not available'));
    const errors: unknown[] = [];
    const stop = watchStored(
      () => {},
      (error) => errors.push(error),
    );
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    stop();
    open.mockRestore();
    expect((errors[0] as Error).message).toBe('IndexedDB is not available');
    await db.open();
  });
});

describe('appendLog', () => {
  it('adds entries to the review log in order, with increasing ids', async () => {
    await db.reviewLog.clear();
    const entry = (ts: number) => ({
      v: 1 as const,
      ts,
      cardKey: AFTER_E4,
      move: 'c7c5',
      grade: 'good' as const,
      assisted: false,
      flags: [],
      source: 'drill' as const,
    });
    const first = await appendLog(entry(1000));
    const second = await appendLog(entry(2000));
    expect(second).toBeGreaterThan(first);
    expect((await db.reviewLog.orderBy('id').toArray()).map((e) => e.ts)).toEqual([1000, 2000]);
  });
});

describe('previewPick on the committed bundle', () => {
  const sicilian = { side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] } as const;
  const french = { side: 'black', eco: 'C00', name: 'French Defense', sans: ['e4', 'e6'] } as const;
  const kingsPawn = { side: 'white', eco: 'B00', name: "King's Pawn Game", sans: ['e4'] } as const;
  let data: OpeningData;
  let eco: EcoData;

  const viewOf = (picks: Pick[]): RepertoireView => {
    const stored = { picks, accepted: new Map(), settings: defaultSettings };
    return { ...stored, data, ...buildView(data, eco.graph, stored) };
  };

  beforeAll(async () => {
    const bytes = readFileSync(new URL('../../../../data/bundles/2025-09-800-rapid.sqlite.gz', import.meta.url));
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes)));
    data = await loadBundle('bundle.sqlite.gz', () => initSqlJs());
    vi.unstubAllGlobals();
    eco = loadEco();
  });

  it('counts 46 cards in 24 lessons for a Black Sicilian at the defaults', () => {
    const preview = previewPick(data, eco.graph, viewOf([]), { ...sicilian, sans: [...sicilian.sans] });
    expect(preview).toMatchObject({ cards: 46, lessons: 24, conflicts: [] });
  });

  it('counts only the cards a pick adds to the current repertoire', () => {
    const current = viewOf([{ ...sicilian, sans: [...sicilian.sans], id: 1 }]);
    expect(previewPick(data, eco.graph, current, { ...sicilian, sans: [...sicilian.sans] })).toMatchObject({
      cards: 0,
      lessons: 0,
    });
    // White cards never share a key with Black ones: the White pick's cards all count.
    expect(previewPick(data, eco.graph, current, { ...kingsPawn, sans: [...kingsPawn.sans] })).toMatchObject({
      cards: 65,
      lessons: 34,
      conflicts: [],
    });
  });

  it('counts the learned cards an edit drops from the repertoire', () => {
    const view = viewOf([{ ...sicilian, sans: [...sicilian.sans], id: 1 }]);
    const afterNf3 = [...view.rep.cards.values()].find((c) => c.path.map((m) => m.uci).join(' ') === 'e2e4 c7c5 g1f3');
    if (!afterNf3) throw new Error('no card after 1.e4 c5 2.Nf3');
    // Learned: the card after 1.e4 and the card after 1.e4 c5 2.Nf3.
    const states = new Map([[AFTER_E4, {}], [afterNf3.key, {}]]);
    // 1…e5 instead of 1…c5 drops every card after 1…c5, the one learned after 2.Nf3 among them.
    expect(learnedDropped(data, eco.graph, view, states, AFTER_E4, ['e7e5'])).toEqual([afterNf3.key]);
    // Accepting 1…e5 as well keeps 1…c5 followed: nothing drops.
    expect(learnedDropped(data, eco.graph, view, states, AFTER_E4, ['c7c5', 'e7e5'])).toEqual([]);
    // A change below the learned cards drops only cards not learned.
    const deep = [...view.rep.cards.values()].find((c) => c.path.length === 7);
    if (!deep) throw new Error('no card at ply 7');
    const other = data.positions.get(deep.key)?.moves.find((m) => m.uci !== deep.accepted[0]);
    if (!other) throw new Error('no other move at the deep card');
    expect(learnedDropped(data, eco.graph, view, states, deep.key, [other.uci])).toEqual([]);
  });

  it('counts the learned cards removing a pick drops; adding it again brings the same cards back (DIRECTIVES 1.16)', () => {
    const picks: Pick[] = [
      { ...sicilian, sans: [...sicilian.sans], id: 1 },
      { ...kingsPawn, sans: [...kingsPawn.sans], id: 2 },
    ];
    const view = viewOf(picks);
    const black = sideCards(view.rep, 'black').map((c) => c.key);
    const afterNf3 = black.find((k) => view.rep.cards.get(k)?.path.map((m) => m.uci).join(' ') === 'e2e4 c7c5 g1f3');
    if (!afterNf3) throw new Error('no card after 1.e4 c5 2.Nf3');
    // Learned: the Black cards after 1.e4 and after 1.e4 c5 2.Nf3, and White's first card.
    const states = new Map([[AFTER_E4, {}], [afterNf3, {}], [START, {}]]);
    expect(pickDropped(data, eco.graph, view, states, 1).sort()).toEqual([AFTER_E4, afterNf3].sort());
    expect(pickDropped(data, eco.graph, view, new Map(), 1)).toEqual([]);
    expect(pickDropped(data, eco.graph, view, states, 2)).toEqual([START]);
    // Removed, then added again (with the next id): the same Black cards.
    const without = viewOf([picks[1]!]);
    expect(sideCards(without.rep, 'black')).toEqual([]);
    const again = viewOf([picks[1]!, { ...picks[0]!, id: 3 }]);
    expect(sideCards(again.rep, 'black').map((c) => c.key)).toEqual(black);
  });

  it('counts the learned cards a change of settings drops (DIRECTIVES 1.15)', () => {
    const view = viewOf([{ ...sicilian, sans: [...sicilian.sans], id: 1 }]);
    const afterNf3 = [...view.rep.cards.values()].find((c) => c.path.map((m) => m.uci).join(' ') === 'e2e4 c7c5 g1f3');
    if (!afterNf3) throw new Error('no card after 1.e4 c5 2.Nf3');
    const states = new Map([[AFTER_E4, {}], [afterNf3.key, {}]]);
    // Depth 1: only your first move stays a card, so the card after 2.Nf3 drops.
    expect(settingsDropped(data, eco.graph, view, states, { ...defaultSettings, depth: 1 })).toEqual([afterNf3.key]);
    // A coverage goal of 1 in 10 keeps both learned cards (they are reached far more often).
    expect(settingsDropped(data, eco.graph, view, states, { ...defaultSettings, coverage: 10 })).toEqual([]);
    // Settings that do not change the cards drop nothing, without building anything.
    expect(changesCards(defaultSettings, { ...defaultSettings, newPerDay: 20, lessonLength: 3 })).toBe(false);
    expect(settingsDropped(data, eco.graph, view, states, { ...defaultSettings, newPerDay: 20 })).toEqual([]);
    // Cards not learned do not count.
    expect(settingsDropped(data, eco.graph, view, new Map(), { ...defaultSettings, depth: 1 })).toEqual([]);
  });

  describe('removing a pick switches the learned moves that came only from it (DIRECTIVES 1.17 §4.2)', () => {
    const introduced = (ts: number, cardKey: PositionKey, move: string): LogEntry => ({
      v: 1, ts, cardKey, move, grade: null, assisted: true, flags: ['introduced'], source: 'drill',
    });

    beforeEach(async () => {
      await Promise.all(db.tables.map((t) => t.clear()));
    });

    /** Sicilian first, French second; 1…c5 and 2…d6 learned from the Sicilian. */
    async function learnedSicilian(): Promise<{ sicilianId: number; frenchId: number; afterNf3: PositionKey }> {
      const sicilianId = await addPick({ ...sicilian, sans: [...sicilian.sans] });
      const frenchId = await addPick({ ...french, sans: [...french.sans] });
      const view = viewOf([{ ...sicilian, sans: [...sicilian.sans], id: sicilianId }]);
      const card = [...view.rep.cards.values()].find((c) => c.path.map((m) => m.uci).join(' ') === 'e2e4 c7c5 g1f3');
      if (!card) throw new Error('no card after 1.e4 c5 2.Nf3');
      await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
      await setAccepted(card.key, [card.accepted[0]!], 'introduced', 1000);
      await appendLog(introduced(1000, AFTER_E4, 'c7c5'));
      await appendLog(introduced(1000, card.key, card.accepted[0]!));
      return { sicilianId, frenchId, afterNf3: card.key };
    }

    async function storedView(): Promise<RepertoireView> {
      const stored = await readStored();
      return { ...stored, data, ...buildView(data, eco.graph, stored) };
    }

    it('counts the learned cards that drop once the move switches', async () => {
      const { sicilianId, frenchId, afterNf3 } = await learnedSicilian();
      const view = await storedView();
      // The learned 1…c5 is followed while the Sicilian is there.
      expect(view.rep.cards.get(AFTER_E4)?.accepted).toEqual(['c7c5']);
      const states = new Map([[AFTER_E4, {}], [afterNf3, {}]]);
      // The card after 1.e4 stays (now with 1…e6); the one after 2.Nf3 drops.
      expect(pickDropped(data, eco.graph, view, states, sicilianId)).toEqual([afterNf3]);
      // Removing the French changes no learned move: nothing learned drops.
      expect(pickDropped(data, eco.graph, view, states, frenchId)).toEqual([]);
    });

    it('removes the pick and switches the move in one transaction', async () => {
      const { sicilianId, frenchId, afterNf3 } = await learnedSicilian();
      const log = await db.reviewLog.toArray();
      const deeper = await db.repertoire.get(afterNf3);
      await removePick(sicilianId, 5000);
      expect((await readStored()).picks.map((p) => p.id)).toEqual([frenchId]);
      expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['e7e6'], source: 'introduced', ts: 5000 });
      // Only the move where the lines part switches; the log stays.
      expect(await db.repertoire.get(afterNf3)).toEqual(deeper);
      expect(await db.reviewLog.toArray()).toEqual(log);
      expect((await storedView()).rep.cards.get(AFTER_E4)?.accepted).toEqual(['e7e6']);
    });

    it('a failed write keeps the pick and the learned move', async () => {
      const { sicilianId } = await learnedSicilian();
      const before = await db.repertoire.toArray();
      const failing = vi.spyOn(db.repertoire, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
      await expect(removePick(sicilianId, 5000)).rejects.toThrow('disk full');
      failing.mockRestore();
      expect((await readStored()).picks.map((p) => p.id)).toContain(sicilianId);
      expect(await db.repertoire.toArray()).toEqual(before);
    });

    it('never switches your own choice', async () => {
      const { sicilianId } = await learnedSicilian();
      await editAccepted(AFTER_E4, { kind: 'make', uci: 'c7c5' }, ['c7c5'], 2000);
      await removePick(sicilianId, 5000);
      expect(await db.repertoire.get(AFTER_E4)).toEqual({ key: AFTER_E4, moves: ['c7c5'], source: 'edited', ts: 2000 });
    });

    it('the next session shows the switched card once with its new move', async () => {
      const { sicilianId } = await learnedSicilian();
      await removePick(sicilianId, 5000);
      const view = await storedView();
      const log = await db.reviewLog.toArray();
      const session = new DrillSession({ ...view, log, dayStartOffset: 0 }, 6000);
      expect(session.view.prompt).toMatchObject({ key: AFTER_E4, mode: 'new', show: { uci: 'e7e6' } });
    });
  });

  it('names the conflict of a pick whose move the earlier pick already sets', () => {
    const current = viewOf([{ ...sicilian, sans: [...sicilian.sans], id: 1 }]);
    const preview = previewPick(data, eco.graph, current, { ...french, sans: [...french.sans] });
    expect(preview.cards).toBe(0);
    expect(preview.conflicts).toEqual([{ pickId: 2, key: AFTER_E4, kept: { pickId: 1 } }]);
    expect(conflictText(preview.conflicts[0]!, preview.rep, preview.picks)).toBe('You already play c5 here (Sicilian Defense)');
  });
});

describe('editedMoves', () => {
  it('makes a move the followed one: alone when it was not accepted, else first of the others', () => {
    expect(editedMoves(['c7c5', 'e7e6'], { kind: 'make', uci: 'e7e5' })).toEqual(['e7e5']);
    expect(editedMoves(['c7c5', 'e7e6'], { kind: 'make', uci: 'e7e6' })).toEqual(['e7e6', 'c7c5']);
  });

  it('appends an accepted move once', () => {
    expect(editedMoves(['c7c5'], { kind: 'add', uci: 'e7e6' })).toEqual(['c7c5', 'e7e6']);
    expect(editedMoves(['c7c5', 'e7e6'], { kind: 'add', uci: 'e7e6' })).toEqual(['c7c5', 'e7e6']);
  });

  it('removes a move, never the last one', () => {
    expect(editedMoves(['c7c5', 'e7e6'], { kind: 'remove', uci: 'c7c5' })).toEqual(['e7e6']);
    expect(() => editedMoves(['c7c5'], { kind: 'remove', uci: 'c7c5' })).toThrow(RangeError);
  });
});

describe('defaultSide', () => {
  const p = (side: Side): Pick => ({ id: 1, side, eco: 'A00', name: 'Line', sans: ['e4'] });
  it('is Black only when every pick is Black', () => {
    expect(defaultSide([])).toBe('white');
    expect(defaultSide([p('black')])).toBe('black');
    expect(defaultSide([p('black'), p('white')])).toBe('white');
  });
});
