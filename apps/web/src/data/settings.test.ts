import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import {
  defaultSettings,
  MIN_GAMES,
  rangeText,
  readSettings,
  repertoireSettings,
  saveSettings,
  SETTING_KEYS,
  settingProblems,
  validSetting,
  withDefaults,
} from './settings';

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
    ['advantageStop', 101],
    ['coverage', 10_001],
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
    ['coverage', 10_000],
    ['coverage', 150.5],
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

describe('validSetting', () => {
  it('uses the same ranges as withDefaults', () => {
    expect(validSetting('coverage', 10)).toBe(true);
    expect(validSetting('coverage', 9)).toBe(false);
    expect(validSetting('retention', 0.97)).toBe(true);
    expect(validSetting('retention', 0.975)).toBe(false);
    expect(validSetting('depth', 7.5)).toBe(false);
    expect(validSetting('advantageStop', 101)).toBe(false); // no "off" in the app (DIRECTIVES 1.15)
    expect(validSetting('coverage', 10_000)).toBe(true);
    expect(validSetting('coverage', 10_001)).toBe(false);
    expect(validSetting('advantageStop', 100)).toBe(false);
    expect(validSetting('newPerDay', Number.NaN)).toBe(false);
    expect(validSetting('sessionSize', '10')).toBe(false);
  });

  it('accepts every default', () => {
    for (const key of SETTING_KEYS) expect(validSetting(key, defaultSettings[key])).toBe(true);
  });
});

describe('settingProblems', () => {
  it('names each setting out of its range', () => {
    expect(settingProblems({ ...defaultSettings, depth: 16, retention: 0.5 })).toEqual(['retention', 'depth']);
    expect(settingProblems(defaultSettings)).toEqual([]);
  });
});

describe('rangeText', () => {
  it('states the range the screen accepts', () => {
    expect(rangeText('coverage')).toBe('10 to 10,000');
    expect(rangeText('newPerDay')).toBe('0 to 50');
    expect(rangeText('retention')).toBe('0.80 to 0.97');
    expect(rangeText('advantageStop')).toBe('55 to 90');
  });
});

describe('saveSettings', () => {
  beforeEach(async () => {
    await db.settings.clear();
  });

  it('stores the settings that readSettings reads back', async () => {
    expect(await readSettings()).toEqual(defaultSettings);
    const changed = { ...defaultSettings, coverage: 200, retention: 0.85, lessonLength: 4 };
    await saveSettings(changed);
    expect(await readSettings()).toEqual(changed);
    expect(await db.settings.get('settings')).toEqual({ ...changed, id: 'settings' });
  });

  it('stores nothing when a setting is out of its range', async () => {
    await saveSettings({ ...defaultSettings, depth: 8 });
    await expect(saveSettings({ ...defaultSettings, depth: 20 })).rejects.toThrow(RangeError);
    expect(await readSettings()).toEqual({ ...defaultSettings, depth: 8 });
  });
});
