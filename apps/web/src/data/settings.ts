import type { RepertoireSettings } from '@opening-trainer/core';

/** The user's settings (DIRECTIVES.md §4.2, §5.2, §5.3); Task 16 adds the screen that edits them. */
export interface Settings {
  /** Coverage goal N: positions reached less often than 1 in N games are left out. */
  coverage: number;
  /** New cards a day. */
  newPerDay: number;
  /** Due positions per session. */
  sessionSize: number;
  /** FSRS target retention. */
  retention: number;
  /** Repertoire depth, in your moves (1–15). */
  depth: number;
  /** Lesson length, in your moves (1–12). */
  lessonLength: number;
  /** Advantage stop: expected score for you at your rating, in percent (55–90; above 100 is off). */
  advantageStop: number;
}

export const defaultSettings: Settings = {
  coverage: 100,
  newPerDay: 10,
  sessionSize: 10,
  retention: 0.9,
  depth: 12,
  lessonLength: 6,
  advantageStop: 60,
};

/** Opponent replies need at least this many in-band games from the position (§4.4); a constant, not a setting. */
export const MIN_GAMES = 50;

const KEYS = Object.keys(defaultSettings) as (keyof Settings)[];

/**
 * Stored settings over the defaults: each setting that is stored as a finite number is kept, any
 * other field (the row's `id`, an unknown key, a missing or non-numeric value) is not.
 */
export function withDefaults(stored: Partial<Record<keyof Settings, unknown>> | undefined): Settings {
  const settings = { ...defaultSettings };
  for (const key of KEYS) {
    const value = stored?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) settings[key] = value;
  }
  return settings;
}

/** The settings `buildRepertoire` reads. */
export function repertoireSettings(s: Settings): RepertoireSettings {
  return { coverage: s.coverage, minGames: MIN_GAMES, depth: s.depth, advantageStop: s.advantageStop };
}
