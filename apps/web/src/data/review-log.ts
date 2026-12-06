import type { LogEntry } from '@opening-trainer/core';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { db } from './db';

/** The review log as stored, in the order written, without the store's ids. */
export async function readLog(): Promise<LogEntry[]> {
  const rows = await db.reviewLog.toArray();
  return rows.map(({ id: _, ...entry }) => entry);
}

/**
 * The review log: read once (`live` false: a drill session works from the log as it was when it
 * started), or kept current (Dexie liveQuery). `undefined` until read; a failure to open or read the
 * store is thrown to the error boundary.
 */
export function useReviewLog(live: boolean): LogEntry[] | undefined {
  const [state, setState] = useState<{ log?: LogEntry[]; error?: unknown }>({});
  useEffect(() => {
    let stopped = false;
    const fail = (error: unknown) => !stopped && setState({ error });
    db.open().catch(fail);
    if (!live) {
      readLog().then((log) => !stopped && setState({ log }), fail);
      return () => {
        stopped = true;
      };
    }
    const subscription = liveQuery(readLog).subscribe({ next: (log) => !stopped && setState({ log }), error: fail });
    return () => {
      stopped = true;
      subscription.unsubscribe();
    };
  }, [live]);
  if (state.error !== undefined) throw state.error;
  return state.log;
}
