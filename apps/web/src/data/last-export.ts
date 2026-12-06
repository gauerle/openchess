/*
 * The time of the last export (DIRECTIVES.md 1.16 §10), for Home. Kept in `localStorage`, not in
 * IndexedDB: it describes this browser's copy, not your data, so it is not part of a backup, and an
 * import (which clears and fills the `settings` table with the backup's settings) leaves it alone.
 */

/** The `localStorage` key of the last export's time (ms since the epoch, as text). */
export const LAST_EXPORT_KEY = 'opening-trainer:last-export';

/** The part of `Storage` used here. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** This browser's `localStorage`, when it can be reached (reading it can throw). */
function browserStore(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** Records `ts` (from `clock.ts`) as the time of the last export. Never throws: a failed write is dropped. */
export function recordExport(ts: number, store: KeyValueStore | undefined = browserStore()): void {
  try {
    store?.setItem(LAST_EXPORT_KEY, String(ts));
  } catch {
    // Storage full or denied: Home keeps showing the earlier export, or none.
  }
}

/** The time of the last export; `undefined` when there is none or it cannot be read. */
export function lastExport(store: KeyValueStore | undefined = browserStore()): number | undefined {
  try {
    const text = store?.getItem(LAST_EXPORT_KEY);
    if (text == null) return undefined;
    const ts = Number(text);
    return Number.isFinite(ts) && ts >= 0 ? ts : undefined;
  } catch {
    return undefined;
  }
}

/** Home's line: "Last export: {local date}" or "No export yet". `date` is `clock.ts`'s `localDate`. */
export function lastExportText(ts: number | undefined, date: (ts: number) => string): string {
  return ts === undefined ? 'No export yet' : `Last export: ${date(ts)}`;
}
