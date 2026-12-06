import type { RepertoireSettings } from '@opening-trainer/core';
import { db } from './db';

/**
 * The user's settings (DIRECTIVES.md §4.2, §5.2, §5.3), edited on the Settings screen. The day
 * start is not a setting: it comes from `clock.ts` (DIRECTIVES.md 1.7).
 */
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
  /** Advantage stop: expected score for you at your rating, in percent (55–90; core reads above 100 as off, the app never stores it). */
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
  coverage: (v) => v >= 10 && v <= 10_000,
  newPerDay: whole(0, 50),
  sessionSize: whole(1, 50),
  retention: (v) => v >= 0.8 && v <= 0.97,
  depth: whole(1, 15),
  lessonLength: whole(1, 12),
  // 55–90 only: no "off" in the app (DIRECTIVES 1.15), though core reads a value above 100 as off.
  advantageStop: (v) => v >= 55 && v <= 90,
};

/** The settings in the order the Settings screen lists them. */
export const SETTING_KEYS = Object.keys(defaultSettings) as (keyof Settings)[];

/** The range the Settings screen offers for each setting (its input's min, max and step). */
export const SETTING_RANGES: Record<keyof Settings, { min: number; max: number; step: number }> = {
  coverage: { min: 10, max: 10_000, step: 1 },
  newPerDay: { min: 0, max: 50, step: 1 },
  sessionSize: { min: 1, max: 50, step: 1 },
  retention: { min: 0.8, max: 0.97, step: 0.01 },
  depth: { min: 1, max: 15, step: 1 },
  lessonLength: { min: 1, max: 12, step: 1 },
  advantageStop: { min: 55, max: 90, step: 1 },
};

/** Whether `value` is a finite number in the range of setting `key`. */
export function validSetting(key: keyof Settings, value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && VALID[key](value);
}

/** The settings whose value is out of its range, in screen order. */
export function settingProblems(settings: Partial<Record<keyof Settings, unknown>>): (keyof Settings)[] {
  return SETTING_KEYS.filter((key) => !validSetting(key, settings[key]));
}

/** The screen's range of a setting in words: "0 to 50", "0.80 to 0.97", "10 to 10,000". */
export function rangeText(key: keyof Settings): string {
  const { min, max, step } = SETTING_RANGES[key];
  const text = (v: number) => (step < 1 ? v.toFixed(2) : v.toLocaleString('en-US'));
  return `${text(min)} to ${text(max)}`;
}

/**
 * Stored settings over the defaults: each setting stored as a finite number in its range is kept;
 * any other value falls back to that setting's default alone. Other fields (the row's `id`, an
 * unknown key) are dropped.
 */
export function withDefaults(stored: Partial<Record<keyof Settings, unknown>> | undefined): Settings {
  const settings = { ...defaultSettings };
  for (const key of SETTING_KEYS) {
    const value = stored?.[key];
    if (validSetting(key, value)) settings[key] = value;
  }
  return settings;
}

/** The stored settings, with the defaults where none are stored. */
export async function readSettings(): Promise<Settings> {
  return withDefaults(await db.settings.get('settings'));
}

/** Stores the settings; rejects with a `RangeError`, storing nothing, when any is out of its range. */
export async function saveSettings(settings: Settings): Promise<void> {
  const problems = settingProblems(settings);
  if (problems.length > 0) throw new RangeError(`settings out of range: ${problems.join(', ')}`);
  const row = { id: 'settings' as const, ...withDefaults(settings) };
  await db.settings.put(row);
}

/** The settings `buildRepertoire` reads. */
export function repertoireSettings(s: Settings): RepertoireSettings {
  return { coverage: s.coverage, minGames: MIN_GAMES, depth: s.depth, advantageStop: s.advantageStop };
}
