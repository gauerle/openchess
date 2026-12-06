import 'fake-indexeddb/auto';
import type { LogEntry, PositionKey } from '@opening-trainer/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { appendLog, db } from './db';
import { readLog } from './review-log';

const entry = (ts: number): LogEntry => ({
  v: 1,
  ts,
  cardKey: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -' as PositionKey,
  move: 'e2e4',
  grade: ts === 1 ? null : 'good',
  assisted: ts === 1,
  flags: ts === 1 ? ['introduced'] : [],
  source: 'drill',
});

describe('readLog', () => {
  beforeEach(async () => {
    await db.reviewLog.clear();
  });

  it('reads the entries in the order written, without the store ids', async () => {
    await appendLog(entry(1));
    await appendLog(entry(5));
    await appendLog(entry(3));
    expect(await readLog()).toEqual([entry(1), entry(5), entry(3)]);
  });
});
