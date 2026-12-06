import { describe, expect, it } from 'vitest';
import { defaultSettings, MIN_GAMES, repertoireSettings, withDefaults } from './settings';

describe('defaultSettings', () => {
  it('holds the plan defaults', () => {
    expect(defaultSettings).toEqual({
      coverage: 100,
      newPerDay: 10,
      sessionSize: 10,
      retention: 0.9,
      depth: 12,
      lessonLength: 6,
      advantageStop: 60,
    });
  });
});

describe('withDefaults', () => {
  it('gives the defaults when nothing is stored', () => {
    expect(withDefaults(undefined)).toEqual(defaultSettings);
  });

  it('keeps stored numbers and drops the row id, unknown keys and non-numbers', () => {
    const stored = { id: 'settings', coverage: 200, depth: 8, lessonLength: 'long', retention: Number.NaN, other: 3 };
    expect(withDefaults(stored as never)).toEqual({ ...defaultSettings, coverage: 200, depth: 8 });
  });
});

describe('repertoireSettings', () => {
  it('passes coverage, depth and advantage stop with the constant minimum of games', () => {
    expect(MIN_GAMES).toBe(50);
    expect(repertoireSettings({ ...defaultSettings, coverage: 300, depth: 9, advantageStop: 70 })).toEqual({
      coverage: 300,
      minGames: 50,
      depth: 9,
      advantageStop: 70,
    });
  });
});
