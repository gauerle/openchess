import type { AcceptedEntry, LogEntry, Pick, PositionKey } from '@opening-trainer/core';
import Dexie, { type EntityTable, type Table } from 'dexie';
import type { Settings } from './settings';

/** A Wikibooks excerpt kept for offline use (filled in Task 14). */
export interface Explanation {
  title: string;
  url: string;
  historyUrl: string;
  excerpt: string;
  lastrevid: number;
  fetched: number;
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
