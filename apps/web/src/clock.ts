/*
 * The only place the web app reads the time or the timezone (core takes both as input).
 */

const MINUTE_MS = 60_000;
const DAY_MINUTES = 1440;
/** Your local day starts at 04:00 (DIRECTIVES.md 1.7 §5.2). */
const DAY_START_MINUTES = 4 * 60;

/** The time now, in ms since the epoch. */
export function now(): number {
  return Date.now();
}

/**
 * The day-start offset for a timezone offset as `Date.getTimezoneOffset()` gives it (minutes to
 * add to local time to get UTC: 180 at UTC−3, −840 at UTC+14): the ms after UTC midnight at which
 * the local day starts at 04:00, `((4·60 + timezoneOffset) mod 1440)` minutes with a non-negative
 * mod, so always in [0, 1 day).
 */
export function dayStartOffsetFor(timezoneOffsetMinutes: number): number {
  const minutes = (((DAY_START_MINUTES + timezoneOffsetMinutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return minutes * MINUTE_MS;
}

/**
 * The day-start offset for this browser's timezone now. Read it once per session and pass the same
 * value to every `SchedulerSettings` and `SessionSettings` of that session.
 */
export function dayStartOffset(): number {
  return dayStartOffsetFor(new Date().getTimezoneOffset());
}
