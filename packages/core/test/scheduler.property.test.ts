import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { State } from 'ts-fsrs';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import {
  appendEntry,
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
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** Same moment, minutes (learning steps) or days (reviews) between entries. */
const forwardGap = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 10 * MIN }), fc.integer({ min: 0, max: 3 * DAY }));
/** As above, plus steps back in time (a clock set back, an import). */
const anyGap = fc.oneof(forwardGap, fc.integer({ min: -3 * DAY, max: 0 }));

function entryArb(gap: fc.Arbitrary<number>) {
  return fc.record({
    gap,
    key: fc.constantFrom(...keys),
    grade: fc.constantFrom<(Grade | null)[]>(null, null, 'again', 'hard', 'good', 'good', 'good'),
    assisted: fc.boolean(),
    flags: fc.subarray(['introduced', 'slip', 'shown']),
  });
}

/** Random logs over three keys; each entry's ts is the previous one plus its gap. */
function logArb(gap: fc.Arbitrary<number>): fc.Arbitrary<LogEntry[]> {
  return fc.array(entryArb(gap), { minLength: 5, maxLength: 60, size: 'medium' }).map((raw) => {
    let ts = t0;
    return raw.map(({ gap: g, key, grade, assisted, flags }): LogEntry => {
      ts += g;
      return { v: 1, ts, cardKey: key, move: 'e2e4', grade, assisted, flags, source: 'drill' };
    });
  });
}

const sortedLog = logArb(forwardGap);
const unsortedLog = logArb(anyGap);

const settingsArb: fc.Arbitrary<SchedulerSettings> = fc.record({
  retention: fc.integer({ min: 70, max: 97 }).map((p) => p / 100),
  dayStartOffset: fc.integer({ min: 0, max: DAY - 1 }),
});

function reduceLog(
  log: readonly LogEntry[],
  s: SchedulerSettings,
  from: ReadonlyMap<PositionKey, CardState> = new Map(),
): Map<PositionKey, CardState> {
  return log.reduce((states, e) => applyEntry(states, e, s), new Map(from));
}

/** Time order; entries with the same ts keep their log order. */
function stableByTs(log: readonly LogEntry[]): LogEntry[] {
  return log
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.ts - b.e.ts || a.i - b.i)
    .map(({ e }) => e);
}

describe('scheduler properties', () => {
  it('the generated logs reach the Review and Relearning states', () => {
    const seen = new Set<number>();
    for (const [log, s] of fc.sample(fc.tuple(sortedLog, settingsArb), 300)) {
      for (const state of replay(log, s).values()) if (state.fsrs) seen.add(state.fsrs.state);
    }
    expect(seen).toContain(State.Review);
    expect(seen).toContain(State.Relearning);
  });

  it('replaying the log always gives the same state, also after a JSON round trip of the log', () => {
    fc.assert(
      fc.property(unsortedLog, settingsArb, (log, s) => {
        const stored = JSON.parse(JSON.stringify(log)) as LogEntry[];
        expect(replay(stored, s)).toEqual(replay(log, s));
      }),
    );
  });

  it('replay equals applying the entries one at a time, for a log in time order', () => {
    fc.assert(
      fc.property(sortedLog, settingsArb, (log, s) => {
        expect(replay(log, s)).toEqual(reduceLog(log, s));
      }),
    );
  });

  it('replaying a prefix and then applying the rest equals replaying the whole log, at every split', () => {
    fc.assert(
      fc.property(sortedLog, settingsArb, (log, s) => {
        const whole = replay(log, s);
        for (let i = 0; i <= log.length; i++) {
          expect(reduceLog(log.slice(i), s, replay(log.slice(0, i), s))).toEqual(whole);
        }
      }),
      { numRuns: 50 },
    );
  });

  it('a log out of time order never throws and replays as its stable time order, leaving the log unchanged', () => {
    fc.assert(
      fc.property(unsortedLog, settingsArb, (log, s) => {
        const copy = structuredClone(log);
        expect(replay(log, s)).toEqual(replay(stableByTs(log), s));
        expect(log).toEqual(copy);
      }),
    );
  });

  it('shuffling a log with distinct timestamps does not change the replay', () => {
    const distinct = logArb(fc.integer({ min: 1, max: 3 * DAY }));
    fc.assert(
      fc.property(
        distinct.chain((log) => fc.tuple(fc.constant(log), fc.shuffledSubarray(log, { minLength: log.length, maxLength: log.length }))),
        settingsArb,
        ([log, shuffled], s) => {
          expect(replay(shuffled, s)).toEqual(replay(log, s));
        },
      ),
    );
  });

  it('appendEntry equals replaying the log with the new entry, wherever its ts falls, and never throws', () => {
    fc.assert(
      fc.property(unsortedLog, entryArb(anyGap), settingsArb, (log, extra, s) => {
        const ts = (log.at(-1)?.ts ?? t0) + extra.gap;
        const e: LogEntry = { v: 1, ts, cardKey: extra.key, move: 'e2e4', grade: extra.grade, assisted: extra.assisted, flags: extra.flags, source: 'drill' };
        const copy = structuredClone(log);
        expect(appendEntry(replay(log, s), log, e, s)).toEqual(replay([...log, e], s));
        expect(log).toEqual(copy);
      }),
    );
  });

  it('appendEntry with an entry at the same ts as the latest one puts it last', () => {
    fc.assert(
      fc.property(sortedLog, entryArb(fc.constant(0)), settingsArb, (log, extra, s) => {
        const ts = log.at(-1)?.ts ?? t0;
        const e: LogEntry = { v: 1, ts, cardKey: extra.key, move: 'e2e4', grade: extra.grade, assisted: extra.assisted, flags: extra.flags, source: 'drill' };
        expect(appendEntry(replay(log, s), log, e, s)).toEqual(replay([...log, e], s));
      }),
    );
  });

  it('shown entries (DIRECTIVES 1.16) anywhere in the log never change the replay', () => {
    const shownArb = fc.array(fc.record({ at: fc.nat(), gap: anyGap, key: fc.constantFrom(...keys) }), { maxLength: 10 });
    fc.assert(
      fc.property(unsortedLog, shownArb, settingsArb, (log, shown, s) => {
        const withShown = [...log];
        for (const { at, gap, key } of shown) {
          const i = at % (withShown.length + 1);
          const ts = (withShown[i]?.ts ?? t0) + gap;
          withShown.splice(i, 0, { v: 1, ts, cardKey: key, move: 'e2e4', grade: null, assisted: true, flags: ['shown'], source: 'drill' });
        }
        expect(replay(withShown, s)).toEqual(replay(log, s));
      }),
    );
  });

  it('applyEntry leaves the states it is given unchanged', () => {
    fc.assert(
      fc.property(sortedLog, entryArb(forwardGap), settingsArb, (log, extra, s) => {
        const before = replay(log, s);
        const snapshot = structuredClone(before);
        const last = log.at(-1)?.ts ?? t0;
        const e: LogEntry = {
          v: 1,
          ts: last + extra.gap,
          cardKey: extra.key,
          move: 'e2e4',
          grade: extra.grade,
          assisted: extra.assisted,
          flags: extra.flags,
          source: 'drill',
        };
        const eCopy = structuredClone(e);
        applyEntry(before, e, s);
        expect(before).toEqual(snapshot);
        expect(e).toEqual(eCopy);
      }),
    );
  });
});
