import 'fake-indexeddb/auto';
import type { PositionKey } from '@opening-trainer/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../data/db';
import { addPick, editAccepted, readStored, removePick, setAccepted, type AcceptedChange } from '../data/repertoire-store';
import { dropWarning, EditFlow } from './edit-flow';

const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -' as PositionKey;

/** A flow at the card after 1.e4 (stored 1…c5) whose edits drop `dropped` learned cards. */
function flow(dropped: number): EditFlow {
  return new EditFlow({
    learnedDropped: () => dropped,
    save: (change: AcceptedChange) => editAccepted(AFTER_E4, change, ['c7c5'], 2000).then(() => undefined),
  });
}

describe('EditFlow', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    await setAccepted(AFTER_E4, ['c7c5'], 'introduced', 1000);
  });

  it('saves at once when no learned card drops', async () => {
    const f = flow(0);
    expect(await f.request({ kind: 'make', uci: 'e7e5' })).toBe('saved');
    expect(f.pending).toBeUndefined();
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['e7e5'], source: 'edited' });
  });

  it('asks first when learned cards drop: Cancel leaves the stored move, Change it writes', async () => {
    const f = flow(3);
    expect(await f.request({ kind: 'make', uci: 'e7e5' })).toBe('asked');
    expect(f.pending?.text).toBe('This removes 3 learned cards from your repertoire. Their history is kept if you switch back.');
    f.cancel();
    expect(f.pending).toBeUndefined();
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['c7c5'], source: 'introduced' });

    await f.request({ kind: 'make', uci: 'e7e5' });
    await f.confirm();
    expect(f.pending).toBeUndefined();
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['e7e5'], source: 'edited' });
  });

  it('says "card" for one', () => {
    expect(dropWarning(1)).toBe('This removes 1 learned card from your repertoire. Their history is kept if you switch back.');
  });

  it('closes the question when the save fails, and passes the error on', async () => {
    const f = new EditFlow({ learnedDropped: () => 1, save: () => Promise.reject(new Error('disk full')) });
    await f.request({ kind: 'remove', uci: 'c7c5' });
    await expect(f.confirm()).rejects.toThrow('disk full');
    expect(f.pending).toBeUndefined();
  });

  it('removing a pick that drops learned cards asks first: Cancel keeps the pick, Change it removes it (DIRECTIVES 1.16)', async () => {
    const id = await addPick({ side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] });
    const f = new EditFlow<number>({ learnedDropped: () => 2, save: (pickId) => removePick(pickId, 1000) });
    expect(await f.request(id)).toBe('asked');
    expect(f.pending?.text).toBe('This removes 2 learned cards from your repertoire. Their history is kept if you switch back.');
    f.cancel();
    expect((await readStored()).picks.map((p) => p.id)).toEqual([id]);
    await f.request(id);
    await f.confirm();
    expect((await readStored()).picks).toEqual([]);
    // The accepted move stays.
    expect(await db.repertoire.get(AFTER_E4)).toMatchObject({ moves: ['c7c5'] });
  });

  it('removing a pick that drops no learned card removes it at once', async () => {
    const id = await addPick({ side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] });
    const f = new EditFlow<number>({ learnedDropped: () => 0, save: (pickId) => removePick(pickId, 1000) });
    expect(await f.request(id)).toBe('saved');
    expect((await readStored()).picks).toEqual([]);
  });
});
