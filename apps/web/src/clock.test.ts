import { localDayStart } from '@opening-trainer/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayStartOffset, dayStartOffsetFor, localDate, localDateFor, now } from './clock';

const HOUR = 3_600_000;

describe('dayStartOffsetFor', () => {
  it('puts the day start at 04:00 local time', () => {
    expect(dayStartOffsetFor(0)).toBe(4 * HOUR); // UTC
    expect(dayStartOffsetFor(180)).toBe(7 * HOUR); // UTC−3: 04:00 is 07:00 UTC
    expect(dayStartOffsetFor(-60)).toBe(3 * HOUR); // UTC+1
    expect(dayStartOffsetFor(-330)).toBe(22.5 * HOUR); // UTC+5:30: 04:00 is 22:30 UTC the day before
  });

  it('wraps negative timezone offsets into [0, 1 day)', () => {
    expect(dayStartOffsetFor(-840)).toBe(14 * HOUR); // UTC+14: 04:00 is 14:00 UTC the day before
    expect(dayStartOffsetFor(-240)).toBe(0); // UTC+4: 04:00 is UTC midnight
    expect(Object.is(dayStartOffsetFor(-240), 0)).toBe(true); // not −0
  });

  it('handles the westernmost zone', () => {
    expect(dayStartOffsetFor(720)).toBe(16 * HOUR); // UTC−12: 04:00 is 16:00 UTC
  });

  it('is always a valid offset for localDayStart', () => {
    for (let tz = -840; tz <= 720; tz += 15) {
      const offset = dayStartOffsetFor(tz);
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(offset).toBeLessThan(24 * HOUR);
      expect(() => localDayStart(0, offset)).not.toThrow();
    }
  });

  it('starts the local day at 04:00 local time', () => {
    // 2026-12-06 03:59 and 04:00 at UTC−3 are 06:59 and 07:00 UTC.
    const offset = dayStartOffsetFor(180);
    const before = Date.UTC(2026, 11, 6, 6, 59);
    const at = Date.UTC(2026, 11, 6, 7, 0);
    expect(localDayStart(at, offset)).toBe(at);
    expect(localDayStart(before, offset)).toBe(at - 24 * HOUR);
  });
});

describe('now and dayStartOffset', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('read the clock and the timezone', () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    expect(now()).toBe(1_800_000_000_000);
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(180);
    expect(dayStartOffset()).toBe(7 * HOUR);
  });
});

describe('localDateFor', () => {
  it('gives the calendar date at a timezone offset as YYYY-MM-DD', () => {
    const t = Date.UTC(2026, 11, 6, 1, 30); // 2026-12-06 01:30 UTC
    expect(localDateFor(t, 0)).toBe('2026-12-06');
    expect(localDateFor(t, 180)).toBe('2026-12-05'); // UTC−3: 22:30 the day before
    expect(localDateFor(t, -840)).toBe('2026-12-06'); // UTC+14: 15:30
    expect(localDateFor(Date.UTC(2026, 0, 1, 23, 0), -60)).toBe('2026-01-02'); // UTC+1: past midnight
  });
});

describe('localDate', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses the browser's timezone at that time", () => {
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(180);
    expect(localDate(Date.UTC(2026, 11, 6, 1, 30))).toBe('2026-12-05');
  });
});
