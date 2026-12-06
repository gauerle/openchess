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

const whole = (min: number, max: number) => (v: number) => Number.isInteger(v) && v >= min && v <= max;

/** The values each setting may take; any other stored value falls back to that setting's default. */
const VALID: Record<keyof Settings, (v: number) => boolean> = {
  coverage: (v) => v >= 10,
  newPerDay: whole(0, 50),
  sessionSize: whole(1, 50),
  retention: (v) => v >= 0.8 && v <= 0.97,
  depth: whole(1, 15),
  lessonLength: whole(1, 12),
  // Above 100 the advantage stop is off.
  advantageStop: (v) => (v >= 55 && v <= 90) || v > 100,
};

const KEYS = Object.keys(defaultSettings) as (keyof Settings)[];

/**
 * Stored settings over the defaults: each setting stored as a finite number in its range is kept;
 * any other value falls back to that setting's default alone. Other fields (the row's `id`, an
 * unknown key) are dropped.
 */
export function withDefaults(stored: Partial<Record<keyof Settings, unknown>> | undefined): Settings {
  const settings = { ...defaultSettings };
  for (const key of KEYS) {
    const value = stored?.[key];
    if (typeof value === 'number' && Number.isFinite(value) && VALID[key](value)) settings[key] = value;
  }
  return settings;
}

/** The settings `buildRepertoire` reads. */
export function repertoireSettings(s: Settings): RepertoireSettings {
  return { coverage: s.coverage, minGames: MIN_GAMES, depth: s.depth, advantageStop: s.advantageStop };
}
