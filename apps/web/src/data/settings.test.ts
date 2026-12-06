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

describe('withDefaults ranges', () => {
  it.each([
    ['coverage', -5],
    ['coverage', 9],
    ['newPerDay', -1],
    ['newPerDay', 51],
    ['newPerDay', 2.5],
    ['sessionSize', 0],
    ['sessionSize', 51],
    ['sessionSize', 3.5],
    ['retention', 0.79],
    ['retention', 0.98],
    ['depth', 0],
    ['depth', 20],
    ['depth', 7.5],
    ['lessonLength', 0],
    ['lessonLength', 13],
    ['advantageStop', 54],
    ['advantageStop', 91],
    ['advantageStop', 100],
    ['depth', Number.NaN],
    ['coverage', Number.POSITIVE_INFINITY],
  ])('falls back to the default %s alone for %s', (key, value) => {
    expect(withDefaults({ coverage: 200, depth: 8, [key]: value })).toEqual({
      ...defaultSettings,
      coverage: key === 'coverage' ? defaultSettings.coverage : 200,
      depth: key === 'depth' ? defaultSettings.depth : 8,
    });
  });

  it.each([
    ['coverage', 10],
    ['coverage', 1000],
    ['newPerDay', 0],
    ['newPerDay', 50],
    ['sessionSize', 1],
    ['sessionSize', 50],
    ['retention', 0.8],
    ['retention', 0.97],
    ['depth', 1],
    ['depth', 15],
    ['lessonLength', 1],
    ['lessonLength', 12],
    ['advantageStop', 55],
    ['advantageStop', 90],
    ['advantageStop', 72.5],
    ['advantageStop', 101],
  ])('keeps %s at %s', (key, value) => {
    expect(withDefaults({ [key]: value })).toEqual({ ...defaultSettings, [key]: value });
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
