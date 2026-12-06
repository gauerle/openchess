import 'fake-indexeddb/auto';
import type { LogEntry, Pick, PositionKey } from '@opening-trainer/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_FORMAT, backupFileName, exportAll, importAll, parseBackup, readBackup, type Backup } from './backup';
import { appendLog, db, type Explanation, type StoredAccepted } from './db';
import { lastExport, LAST_EXPORT_KEY, recordExport } from './last-export';
import { addPick } from './repertoire-store';
import { readLog } from './review-log';
import { defaultSettings, type Settings } from './settings';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' as PositionKey;
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -' as PositionKey;

const entry = (ts: number, more: Partial<LogEntry> = {}): LogEntry => ({
  v: 1,
  ts,
  cardKey: AFTER_E4,
  move: 'c7c5',
  grade: 'good',
  assisted: false,
  flags: [],
  source: 'drill',
  ...more,
});

const LOG: LogEntry[] = [
  entry(1_000, { grade: null, assisted: true, flags: ['introduced'] }),
  entry(61_000, { grade: 'hard', flags: ['slip'] }),
  entry(3_000, { cardKey: START, move: 'e2e4', grade: 'again' }),
];
const PICKS: [Pick, Pick] = [
  { id: 1, side: 'black', eco: 'B20', name: 'Sicilian Defense', sans: ['e4', 'c5'] },
  { id: 3, side: 'white', eco: 'C20', name: "King's Pawn Game", sans: ['e4'] },
];
const REPERTOIRE: [StoredAccepted, StoredAccepted] = [
  { key: AFTER_E4, moves: ['c7c5'], source: 'introduced', ts: 1_000 },
  { key: START, moves: ['e2e4', 'd2d4'], source: 'edited', ts: 2_000 },
];
const SETTINGS: Settings = { ...defaultSettings, coverage: 200, retention: 0.85 };
const EXPLANATION: Explanation = {
  title: 'Page',
  url: 'https://example.org/page',
  historyUrl: 'https://example.org/page?action=history',
  excerpt: 'Sentence one.',
  lastrevid: 1,
  fetched: 1,
  parser: 2,
};

const BACKUP: Backup = {
  format: BACKUP_FORMAT,
  v: 1,
  exportedAt: 1_800_000_000_000,
  reviewLog: LOG,
  picks: PICKS,
  repertoire: REPERTOIRE,
  settings: SETTINGS,
};

async function seed(): Promise<void> {
  for (const e of LOG) await appendLog(e);
  await db.picks.bulkAdd(PICKS);
  await db.repertoire.bulkPut(REPERTOIRE);
  await db.settings.put({ ...SETTINGS, id: 'settings' });
  await db.explanations.put(EXPLANATION);
}

/** Every table as stored, including the log's ids. */
async function snapshot() {
  return {
    reviewLog: await db.reviewLog.toArray(),
    picks: await db.picks.toArray(),
    repertoire: await db.repertoire.toArray(),
    settings: await db.settings.toArray(),
    explanations: await db.explanations.toArray(),
  };
}

const text = (value: unknown) => JSON.stringify(value);
const withLog = (...entries: unknown[]) => text({ ...BACKUP, reviewLog: entries });

function rejected(input: string): string {
  const result = parseBackup(input);
  if (result.ok) throw new Error('expected the backup to be rejected');
  return result.error;
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseBackup', () => {
  it('reads a valid backup', () => {
    expect(parseBackup(text(BACKUP))).toEqual({ ok: true, value: BACKUP });
  });

  it('reads an edited card shown once: grade null, assisted, flag shown (DIRECTIVES 1.16)', () => {
    const shown = entry(90_000, { grade: null, assisted: true, flags: ['shown'] });
    const withShown = { ...BACKUP, reviewLog: [...LOG, shown] };
    expect(parseBackup(text(withShown))).toEqual({ ok: true, value: withShown });
  });

  it('drops fields it does not know (a log entry id, a settings row id)', () => {
    const extra = {
      ...BACKUP,
      reviewLog: LOG.map((e, i) => ({ ...e, id: i + 1 })),
      settings: { ...SETTINGS, id: 'settings' },
      explanations: [EXPLANATION],
    };
    expect(parseBackup(text(extra))).toEqual({ ok: true, value: BACKUP });
  });

  it('rejects a file that is not JSON', () => {
    expect(rejected('not json')).toBe('the file is not JSON');
  });

  it('rejects a file from another app', () => {
    expect(rejected('{"format":"other"}')).toBe('the file is not an Opening Trainer backup');
    expect(rejected('[]')).toBe('the file is not an Opening Trainer backup');
    expect(rejected('null')).toBe('the file is not an Opening Trainer backup');
  });

  it('rejects another backup version', () => {
    expect(rejected(text({ ...BACKUP, v: 2 }))).toBe('the backup is version 2; this app reads version 1');
    expect(rejected(text({ ...BACKUP, v: 0 }))).toBe('the backup is version 0; this app reads version 1');
    expect(rejected(text({ ...BACKUP, v: '1' }))).toBe('the backup has no version number');
  });

  it('rejects a backup without its export time or its lists', () => {
    expect(rejected(text({ ...BACKUP, exportedAt: 'today' }))).toBe('the export time is missing or not a time');
    expect(rejected(text({ ...BACKUP, exportedAt: 1e300 }))).toBe('the export time is missing or not a time');
    expect(rejected(text({ ...BACKUP, exportedAt: -1 }))).toBe('the export time is missing or not a time');
    expect(parseBackup(text({ ...BACKUP, exportedAt: 8.64e15 })).ok).toBe(true);
    expect(rejected(text({ ...BACKUP, reviewLog: undefined }))).toBe('the review log is missing');
    expect(rejected(text({ ...BACKUP, picks: {} }))).toBe('the picks are missing');
    expect(rejected(text({ ...BACKUP, repertoire: null }))).toBe('the repertoire is missing');
    expect(rejected(text({ ...BACKUP, settings: [] }))).toBe('the settings are missing');
  });

  it('rejects a log entry without cardKey', () => {
    const { cardKey: _, ...noKey } = entry(5);
    expect(rejected(withLog(entry(1), noKey))).toBe('review log entry 2: cardKey is missing or not a position');
  });

  it.each([
    ['v', 2, 'review log entry 1: v is not 1'],
    ['ts', '5', 'review log entry 1: ts is missing or not a time'],
    ['ts', null, 'review log entry 1: ts is missing or not a time'],
    ['ts', 1e300, 'review log entry 1: ts is missing or not a time'],
    ['ts', -1, 'review log entry 1: ts is missing or not a time'],
    ['cardKey', 'not a position', 'review log entry 1: cardKey is missing or not a position'],
    ['cardKey', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'review log entry 1: cardKey is missing or not a position'],
    ['move', 'e4', 'review log entry 1: move is missing or not a UCI move'],
    ['move', undefined, 'review log entry 1: move is missing or not a UCI move'],
    ['grade', 'easy', 'review log entry 1: grade is not again, hard, good or null'],
    ['grade', undefined, 'review log entry 1: grade is not again, hard, good or null'],
    ['assisted', 'no', 'review log entry 1: assisted is missing or not true or false'],
    ['flags', 'slip', 'review log entry 1: flags is missing or not a list of words'],
    ['flags', [1], 'review log entry 1: flags is missing or not a list of words'],
    ['source', 'game', 'review log entry 1: source is not drill'],
  ])('rejects a log entry whose %s is %j', (field, value, message) => {
    expect(rejected(withLog({ ...entry(1), [field]: value }))).toBe(message);
  });

  it('rejects a log entry that is not an object', () => {
    expect(rejected(withLog('entry'))).toBe('review log entry 1 is not an entry');
  });

  it.each([
    ['id', 0, 'pick 1: id is missing or not a positive whole number'],
    ['id', 1.5, 'pick 1: id is missing or not a positive whole number'],
    ['id', 2 ** 53, 'pick 1: id is missing or not a positive whole number'],
    ['id', 1e300, 'pick 1: id is missing or not a positive whole number'],
    ['side', 'red', 'pick 1: side is not white or black'],
    ['eco', 20, 'pick 1: eco is missing or not text'],
    ['name', undefined, 'pick 1: name is missing or not text'],
    ['sans', ['e4', 5], 'pick 1: sans is missing or not a list of moves'],
  ])('rejects a pick whose %s is %j', (field, value, message) => {
    expect(rejected(text({ ...BACKUP, picks: [{ ...PICKS[0], [field]: value }] }))).toBe(message);
  });

  it('rejects two picks with the same id', () => {
    expect(rejected(text({ ...BACKUP, picks: [PICKS[0], { ...PICKS[1], id: 1 }] }))).toBe('pick 2: id 1 is used twice');
  });

  it.each([
    ['key', 'nowhere', 'accepted entry 1: key is missing or not a position'],
    ['moves', [], 'accepted entry 1: moves is missing, empty or not a list of UCI moves'],
    ['moves', undefined, 'accepted entry 1: moves is missing, empty or not a list of UCI moves'],
    ['moves', ['c5'], 'accepted entry 1: moves is missing, empty or not a list of UCI moves'],
    ['source', 'game', 'accepted entry 1: source is not introduced or edited'],
    ['ts', undefined, 'accepted entry 1: ts is missing or not a time'],
    ['ts', 1e300, 'accepted entry 1: ts is missing or not a time'],
    ['ts', -5, 'accepted entry 1: ts is missing or not a time'],
  ])('rejects an accepted entry whose %s is %j', (field, value, message) => {
    expect(rejected(text({ ...BACKUP, repertoire: [{ ...REPERTOIRE[0], [field]: value }] }))).toBe(message);
  });

  it('rejects two accepted entries for the same position', () => {
    expect(rejected(text({ ...BACKUP, repertoire: [REPERTOIRE[0], REPERTOIRE[0]] }))).toBe(
      'accepted entry 2: its position is listed twice',
    );
  });

  it.each([
    ['retention', 0.5],
    ['depth', 16],
    ['newPerDay', 2.5],
    ['coverage', '100'],
    ['advantageStop', undefined],
    ['advantageStop', 101],
    ['coverage', 20_000],
  ])('rejects settings with %s at %j (out of range or missing)', (key, value) => {
    expect(rejected(text({ ...BACKUP, settings: { ...SETTINGS, [key]: value } }))).toBe(
      `the setting ${key} is missing or out of its range`,
    );
  });
});

describe('readBackup and exportAll', () => {
  it('reads every store but explanations, the log without its ids', async () => {
    await seed();
    expect(await readBackup(BACKUP.exportedAt)).toEqual(BACKUP);
  });

  it('exports the stored settings with the defaults where none are stored', async () => {
    expect(await readBackup(5)).toEqual({ ...BACKUP, exportedAt: 5, reviewLog: [], picks: [], repertoire: [], settings: defaultSettings });
  });

  it('round-trips: an export parses back to what is stored', async () => {
    await seed();
    const blob = await exportAll(BACKUP.exportedAt);
    expect(blob.type).toBe('application/json');
    expect(parseBackup(await blob.text())).toEqual({ ok: true, value: BACKUP });
  });
});

describe('the last export time (DIRECTIVES 1.16 §10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is no part of a backup, and an import leaves it as it was', async () => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) });
    await seed();
    recordExport(BACKUP.exportedAt);
    const exported = await (await exportAll(BACKUP.exportedAt)).text();
    expect(exported).not.toContain(LAST_EXPORT_KEY);
    expect(Object.keys(JSON.parse(exported) as object).sort()).toEqual(
      ['exportedAt', 'format', 'picks', 'repertoire', 'reviewLog', 'settings', 'v'],
    );
    await importAll({ ...BACKUP, exportedAt: 5 });
    expect(lastExport()).toBe(BACKUP.exportedAt);
  });
});

describe('backupFileName', () => {
  it('is named with the local date of the export', () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(180);
    expect(backupFileName(Date.UTC(2026, 11, 6, 1, 30))).toBe('opening-trainer-backup-2026-12-05.json');
  });
});

describe('importAll', () => {
  it('replaces the review log, picks, repertoire and settings, and keeps the explanations', async () => {
    await appendLog(entry(99, { cardKey: START, move: 'd2d4' }));
    await db.picks.add({ id: 7, side: 'white', eco: 'D00', name: "Queen's Pawn Game", sans: ['d4'] });
    await db.repertoire.put({ key: START, moves: ['d2d4'], source: 'introduced', ts: 1 });
    await db.settings.put({ ...defaultSettings, depth: 3, id: 'settings' });
    await db.explanations.put(EXPLANATION);

    await importAll(BACKUP);

    // Picks are renumbered 1..n in id order (ids 1 and 3 become 1 and 2).
    const renumbered = [PICKS[0], { ...PICKS[1], id: 2 }];
    expect(await readLog()).toEqual(LOG);
    expect(await db.picks.toArray()).toEqual(renumbered);
    expect(await db.repertoire.orderBy('key').toArray()).toEqual([...REPERTOIRE].sort((a, b) => (a.key < b.key ? -1 : 1)));
    expect(await db.settings.toArray()).toEqual([{ ...SETTINGS, id: 'settings' }]);
    expect(await db.explanations.toArray()).toEqual([EXPLANATION]);
    expect(await readBackup(BACKUP.exportedAt)).toEqual({ ...BACKUP, picks: renumbered });
  });

  it('renumbers picks in id order, so the earlier pick stays first', async () => {
    await importAll({ ...BACKUP, picks: [{ ...PICKS[1], id: 40 }, { ...PICKS[0], id: 9 }] });
    expect(await db.picks.toArray()).toEqual([PICKS[0], { ...PICKS[1], id: 2 }]);
  });

  it('leaves new picks working after a backup with the largest allowed pick id', async () => {
    const text = JSON.stringify({ ...BACKUP, picks: [{ ...PICKS[0], id: Number.MAX_SAFE_INTEGER }] });
    const parsed = parseBackup(text);
    if (!parsed.ok) throw new Error(parsed.error);
    await importAll(parsed.value);
    expect(await db.picks.toArray()).toEqual([{ ...PICKS[0], id: 1 }]);
    // The store's key generator never goes back (clearing a store keeps it), so only its range is known.
    const id = await addPick({ side: 'white', eco: 'D00', name: "Queen's Pawn Game", sans: ['d4'] });
    expect(Number.isSafeInteger(id) && id > 1).toBe(true);
    expect(await db.picks.count()).toBe(2);
  });

  it('leaves new picks working after another import that follows it', async () => {
    const big = parseBackup(JSON.stringify({ ...BACKUP, picks: [{ ...PICKS[0], id: Number.MAX_SAFE_INTEGER }] }));
    if (!big.ok) throw new Error(big.error);
    await importAll(big.value);
    await importAll(BACKUP);
    expect(await db.picks.toArray()).toEqual([PICKS[0], { ...PICKS[1], id: 2 }]);
    const id = await addPick({ side: 'white', eco: 'D00', name: "Queen's Pawn Game", sans: ['d4'] });
    expect(Number.isSafeInteger(id) && id > 2).toBe(true);
    expect(await db.picks.count()).toBe(3);
  });

  // Review Focus 3: a failed import leaves every table as it was.
  it('leaves every table as it was when a write fails part-way', async () => {
    await seed();
    const before = await snapshot();
    const other: Backup = { ...BACKUP, reviewLog: [entry(5)], picks: [PICKS[1]], repertoire: [REPERTOIRE[1]] };
    vi.spyOn(db.settings, 'put').mockRejectedValue(new Error('disk full'));
    await expect(importAll(other)).rejects.toThrow('disk full');
    expect(await snapshot()).toEqual(before);
  });

  it('leaves every table as it was when the backup holds one position twice', async () => {
    await seed();
    const before = await snapshot();
    // parseBackup never lets this through; importAll is still all or nothing.
    await expect(
      importAll({ ...BACKUP, reviewLog: [entry(5)], repertoire: [REPERTOIRE[0], REPERTOIRE[0]] }),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  });

  it.each([
    ['another format', '{"format":"other"}'],
    ['an older version', text({ ...BACKUP, v: 0 })],
    ['a corrupt file', text(BACKUP).slice(0, 100)],
  ])('changes nothing for %s (it never parses)', async (_, input) => {
    await seed();
    const before = await snapshot();
    const result = parseBackup(input);
    expect(result.ok).toBe(false);
    if (result.ok) await importAll(result.value);
    expect(await snapshot()).toEqual(before);
  });
});
