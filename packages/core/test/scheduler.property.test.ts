import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import {
  applyEntry,
  positionKey,
  replay,
  type CardState,
  type Grade,
  type LogEntry,
  type PositionKey,
  type SchedulerSettings,
} from '../src/index';

const fens = [
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
];
const keys: PositionKey[] = fens.map((fen) => positionKey(Chess.fromSetup(parseFen(fen).unwrap()).unwrap()));

const t0 = Date.UTC(2026, 11, 5, 9, 0, 0);
const THREE_DAYS = 3 * 24 * 60 * 60_000;

const entry = fc.record({
  gap: fc.integer({ min: 0, max: THREE_DAYS }),
  key: fc.constantFrom(...keys),
  grade: fc.constantFrom<(Grade | null)[]>(null, null, 'again', 'hard', 'good', 'good'),
  assisted: fc.boolean(),
  flags: fc.subarray(['introduced', 'slip']),
});

/** Random logs over three keys with increasing timestamps. */
const logArb = fc.array(entry, { maxLength: 40 }).map((raw) => {
  let ts = t0;
  return raw.map(({ gap, key, grade, assisted, flags }): LogEntry => {
    ts += gap;
    return { v: 1, ts, cardKey: key, move: 'e2e4', grade, assisted, flags, source: 'drill' };
  });
});

const settingsArb = fc.constantFrom<SchedulerSettings[]>({ retention: 0.8 }, { retention: 0.9 }, { retention: 0.95 });

function reduceLog(
  log: readonly LogEntry[],
  s: SchedulerSettings,
  from: ReadonlyMap<PositionKey, CardState> = new Map(),
): Map<PositionKey, CardState> {
  return log.reduce((states, e) => applyEntry(states, e, s), new Map(from));
}

describe('scheduler properties', () => {
  it('replaying the log always gives the same state, also after a JSON round trip of the log', () => {
    fc.assert(
      fc.property(logArb, settingsArb, (log, s) => {
        const stored = JSON.parse(JSON.stringify(log)) as LogEntry[];
        expect(replay(stored, s)).toEqual(replay(log, s));
      }),
    );
  });

  it('replay equals applying the entries one at a time', () => {
    fc.assert(
      fc.property(logArb, settingsArb, (log, s) => {
        expect(replay(log, s)).toEqual(reduceLog(log, s));
      }),
    );
  });

  it('replaying a prefix and then applying the rest equals replaying the whole log, at every split', () => {
    fc.assert(
      fc.property(logArb, settingsArb, (log, s) => {
        const whole = replay(log, s);
        for (let i = 0; i <= log.length; i++) {
          expect(reduceLog(log.slice(i), s, replay(log.slice(0, i), s))).toEqual(whole);
        }
      }),
      { numRuns: 50 },
    );
  });

  it('applyEntry leaves the states it is given unchanged', () => {
    fc.assert(
      fc.property(logArb, entry, settingsArb, (log, extra, s) => {
        const before = replay(log, s);
        const snapshot = structuredClone(before);
        const last = log.at(-1)?.ts ?? t0;
        applyEntry(
          before,
          { v: 1, ts: last + extra.gap, cardKey: extra.key, move: 'e2e4', grade: extra.grade, assisted: extra.assisted, flags: extra.flags, source: 'drill' },
          s,
        );
        expect(before).toEqual(snapshot);
      }),
    );
  });
});
