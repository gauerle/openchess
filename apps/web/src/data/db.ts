import type { AcceptedEntry, LogEntry, Pick, PositionKey } from '@opening-trainer/core';
import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Settings } from './settings';

/** A Wikibooks excerpt kept for offline use (Task 14). */
export interface Explanation {
  title: string;
  url: string;
  historyUrl: string;
  excerpt: string;
  lastrevid: number;
  fetched: number;
  /** The excerpt parser's version (`PARSER_VERSION` in `services/wikibooks.ts`); absent in Task 14's first records. */
  parser?: number;
}

export type StoredLogEntry = LogEntry & { id?: number };
export type StoredAccepted = AcceptedEntry & { ts: number };
export type StoredSettings = Settings & { id: 'settings' };

export type OpeningDb = Dexie & {
  reviewLog: Table<StoredLogEntry, number>;
  picks: EntityTable<Pick, 'id'>;
  repertoire: Table<StoredAccepted, PositionKey>;
  explanations: Table<Explanation, string>;
  settings: Table<StoredSettings, string>;
};

/** The app's IndexedDB database (DIRECTIVES.md §10 storage). */
export const db = new Dexie('opening-trainer') as OpeningDb;

db.version(1).stores({
  reviewLog: '++id, ts, cardKey',
  picks: '++id',
  repertoire: 'key',
  explanations: 'title',
  settings: 'id',
});

/**
 * Appends one entry to the review log; returns its id. The log is append-only (DIRECTIVES.md §10):
 * this is the only write path to `reviewLog`, besides Task 16's `importAll`, which replaces the log
 * from a backup file.
 */
export async function appendLog(entry: LogEntry): Promise<number> {
  return db.reviewLog.add({ ...entry, flags: [...entry.flags] });
}
