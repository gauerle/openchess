import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../data/settings';
import { followStored, formOf, invalidFields, valuesOf } from './settings-form';

describe('form values', () => {
  it('reads the typed fields as numbers, an empty one as out of range', () => {
    const form = { ...formOf(defaultSettings), depth: ' ', retention: '0.85' };
    expect(valuesOf(form)).toMatchObject({ retention: 0.85 });
    expect(invalidFields(form)).toEqual(new Set(['depth']));
    expect(invalidFields({ ...formOf(defaultSettings), coverage: '10001', advantageStop: '101' })).toEqual(
      new Set(['coverage', 'advantageStop']),
    );
  });
});

describe('followStored', () => {
  const stored = { ...defaultSettings, newPerDay: 20 };

  it('fills the form from the first stored settings', () => {
    expect(followStored(undefined, defaultSettings)).toEqual({
      base: defaultSettings,
      form: formOf(defaultSettings),
      stale: false,
    });
  });

  it('refills a form you have not edited when the stored settings change', () => {
    const state = { base: defaultSettings, form: formOf(defaultSettings) };
    expect(followStored(state, stored)).toEqual({ base: stored, form: formOf(stored), stale: false });
  });

  it('takes the stored settings when the form already holds them (your own save)', () => {
    const state = { base: defaultSettings, form: { ...formOf(defaultSettings), newPerDay: '20' } };
    expect(followStored(state, stored)).toEqual({ base: stored, form: formOf(stored), stale: false });
  });

  it('keeps an edited form and marks it stale when the settings changed elsewhere', () => {
    const state = { base: defaultSettings, form: { ...formOf(defaultSettings), depth: '8' } };
    expect(followStored(state, stored)).toEqual({ ...state, stale: true });
    // Unchanged stored settings: nothing to follow.
    expect(followStored(state, defaultSettings)).toEqual({ ...state, stale: false });
  });
});
