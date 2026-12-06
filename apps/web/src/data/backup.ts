import { err, normaliseKey, ok, type LogEntry, type Pick, type PositionKey, type Result } from '@opening-trainer/core';
import { localDate, now } from '../clock';
import { db, type StoredAccepted } from './db';
import { readLog } from './review-log';
import { settingProblems, withDefaults, type Settings } from './settings';

export const BACKUP_FORMAT = 'opening-trainer-backup';

/**
 * One file with your data (DIRECTIVES.md §10 backup): the review log, picks, accepted moves and
 * settings. Wikibooks excerpts (`explanations`) are left out: they are a cache that refills itself.
 */
export interface Backup {
  format: typeof BACKUP_FORMAT;
  v: 1;
  exportedAt: number;
  reviewLog: LogEntry[];
  picks: Pick[];
  repertoire: StoredAccepted[];
  settings: Settings;
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const GRADES = new Set(['again', 'hard', 'good']);

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** A position key in its normal form (`positionKey`), as the app writes them. */
function isKey(value: unknown): value is PositionKey {
  if (typeof value !== 'string') return false;
  const key = normaliseKey(value);
  return key.ok && key.value === value;
}
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Thrown inside `parseBackup` with the reason the file is refused. */
class Invalid extends Error {}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Invalid(message);
}

function logEntry(value: unknown, n: number): LogEntry {
  const at = `review log entry ${n}`;
  check(isObject(value), `${at} is not an entry`);
  const { v, ts, cardKey, move, grade, assisted, flags, source } = value;
  check(v === 1, `${at}: v is not 1`);
  check(isNumber(ts), `${at}: ts is missing or not a number`);
  check(isKey(cardKey), `${at}: cardKey is missing or not a position`);
  check(typeof move === 'string' && UCI.test(move), `${at}: move is missing or not a UCI move`);
  check(grade === null || (typeof grade === 'string' && GRADES.has(grade)), `${at}: grade is not again, hard, good or null`);
  check(typeof assisted === 'boolean', `${at}: assisted is missing or not true or false`);
  check(isStrings(flags), `${at}: flags is missing or not a list of words`);
  check(source === 'drill', `${at}: source is not drill`);
  return { v, ts, cardKey, move, grade: grade as LogEntry['grade'], assisted, flags: [...flags], source };
}

function pick(value: unknown, n: number, ids: Set<number>): Pick {
  const at = `pick ${n}`;
  check(isObject(value), `${at} is not a pick`);
  const { id, side, eco, name, sans } = value;
  check(typeof id === 'number' && Number.isInteger(id) && id > 0, `${at}: id is missing or not a positive whole number`);
  check(!ids.has(id), `${at}: id ${id} is used twice`);
  ids.add(id);
  check(side === 'white' || side === 'black', `${at}: side is not white or black`);
  check(typeof eco === 'string', `${at}: eco is missing or not text`);
  check(typeof name === 'string', `${at}: name is missing or not text`);
  check(isStrings(sans), `${at}: sans is missing or not a list of moves`);
  return { id, side, eco, name, sans: [...sans] };
}

function accepted(value: unknown, n: number, keys: Set<string>): StoredAccepted {
  const at = `accepted entry ${n}`;
  check(isObject(value), `${at} is not an entry`);
  const { key, moves, source, ts } = value;
  check(isKey(key), `${at}: key is missing or not a position`);
  check(!keys.has(key), `${at}: its position is listed twice`);
  keys.add(key);
  check(
    isStrings(moves) && moves.length > 0 && moves.every((m) => UCI.test(m)),
    `${at}: moves is missing, empty or not a list of UCI moves`,
  );
  check(source === 'introduced' || source === 'edited', `${at}: source is not introduced or edited`);
  check(isNumber(ts), `${at}: ts is missing or not a number`);
  return { key, moves: [...moves], source, ts };
}

function settings(value: unknown): Settings {
  check(isObject(value), 'the settings are missing');
  // The same range checks as stored settings (settings.ts); a backup with a setting out of its
  // range is refused rather than clamped, as it was not written by this app.
  const [problem] = settingProblems(value);
  check(problem === undefined, `the setting ${problem} is missing or out of its range`);
  return withDefaults(value);
}

/**
 * Reads a backup file. Refuses (with the reason, in words) a file that is not JSON, another
 * `format`, another `v`, and any entry, pick, accepted entry or setting that is missing a field,
 * has the wrong type or is out of range. Fields it does not know are dropped.
 */
export function parseBackup(text: string): Result<Backup, string> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return err('the file is not JSON');
  }
  try {
    check(isObject(json) && json.format === BACKUP_FORMAT, 'the file is not an Opening Trainer backup');
    check(typeof json.v === 'number', 'the backup has no version number');
    check(json.v === 1, `the backup is version ${json.v}; this app reads version 1`);
    check(isNumber(json.exportedAt), 'the export time is missing');
    check(Array.isArray(json.reviewLog), 'the review log is missing');
    check(Array.isArray(json.picks), 'the picks are missing');
    check(Array.isArray(json.repertoire), 'the repertoire is missing');
    const ids = new Set<number>();
    const keys = new Set<string>();
    return ok({
      format: BACKUP_FORMAT,
      v: 1,
      exportedAt: json.exportedAt,
      reviewLog: json.reviewLog.map((e, i) => logEntry(e, i + 1)),
      picks: json.picks.map((p, i) => pick(p, i + 1, ids)),
      repertoire: json.repertoire.map((a, i) => accepted(a, i + 1, keys)),
      settings: settings(json.settings),
    });
  } catch (error) {
    if (error instanceof Invalid) return err(error.message);
    throw error;
  }
}

/** Your data as a backup, read in one transaction; settings with the defaults where none are stored. */
export async function readBackup(exportedAt: number): Promise<Backup> {
  return db.transaction('r', [db.reviewLog, db.picks, db.repertoire, db.settings], async () => {
    const [reviewLog, picks, repertoire, stored] = await Promise.all([
      readLog(),
      db.picks.toArray(),
      db.repertoire.toArray(),
      db.settings.get('settings'),
    ]);
    return { format: BACKUP_FORMAT, v: 1, exportedAt, reviewLog, picks, repertoire, settings: withDefaults(stored) };
  });
}

/** Your data as a JSON file (see `Backup`). */
export async function exportAll(exportedAt: number = now()): Promise<Blob> {
  return new Blob([JSON.stringify(await readBackup(exportedAt))], { type: 'application/json' });
}

/** The file name of a backup exported at `exportedAt`, with its local date. */
export function backupFileName(exportedAt: number): string {
  return `opening-trainer-backup-${localDate(exportedAt)}.json`;
}

/**
 * Replaces the review log, picks, accepted moves and settings with the backup's, in one Dexie
 * transaction: when any write fails, every table stays as it was (Review Focus 3). Besides
 * `appendLog`, this is the only writer of `reviewLog` (Task 12). Excerpts are kept.
 */
export async function importAll(b: Backup): Promise<void> {
  await db.transaction('rw', [db.reviewLog, db.picks, db.repertoire, db.settings], async () => {
    await Promise.all([db.reviewLog.clear(), db.picks.clear(), db.repertoire.clear(), db.settings.clear()]);
    await db.reviewLog.bulkAdd(b.reviewLog.map((e) => ({ ...e, flags: [...e.flags] })));
    await db.picks.bulkAdd(b.picks.map((p) => ({ ...p, sans: [...p.sans] })));
    await db.repertoire.bulkAdd(b.repertoire.map((a) => ({ ...a, moves: [...a.moves] })));
    await db.settings.put({ id: 'settings', ...b.settings });
  });
}
