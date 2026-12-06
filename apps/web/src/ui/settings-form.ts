import { defaultSettings, SETTING_KEYS, validSetting, type Settings } from '../data/settings';

/** The Settings form: each field as typed. */
export type SettingsForm = Record<keyof Settings, string>;

/** The settings that need the opening data to be checked before saving (they change the cards). */
export const CARD_SETTINGS: readonly (keyof Settings)[] = ['coverage', 'depth', 'advantageStop'];

export function formOf(s: Settings): SettingsForm {
  const form = {} as SettingsForm;
  for (const key of SETTING_KEYS) form[key] = String(s[key]);
  return form;
}

/** The form's values as numbers (an empty field reads as NaN, so it is out of range). */
export function valuesOf(form: SettingsForm): Settings {
  const values = { ...defaultSettings };
  for (const key of SETTING_KEYS) values[key] = form[key].trim() === '' ? Number.NaN : Number(form[key]);
  return values;
}

/** The fields whose value is out of range. */
export function invalidFields(form: SettingsForm): Set<keyof Settings> {
  const values = valuesOf(form);
  return new Set(SETTING_KEYS.filter((key) => !validSetting(key, values[key])));
}

export function sameSettings(a: Settings, b: Settings): boolean {
  return SETTING_KEYS.every((key) => a[key] === b[key]);
}

/** The form and the stored settings it was filled from (`base`). */
export interface FormState {
  base: Settings;
  form: SettingsForm;
}

/**
 * Follows the stored settings (DIRECTIVES.md 1.15 review): when they change, a form you have not
 * edited (or that already holds the new values) is refilled from them; a form you have edited keeps
 * your values and is `stale` until you reload the stored ones.
 */
export function followStored(state: FormState | undefined, stored: Settings): FormState & { stale: boolean } {
  if (!state) return { base: stored, form: formOf(stored), stale: false };
  if (sameSettings(state.base, stored)) return { ...state, stale: false };
  const typed = valuesOf(state.form);
  if (sameSettings(typed, state.base) || sameSettings(typed, stored)) {
    return { base: stored, form: formOf(stored), stale: false };
  }
  return { ...state, stale: true };
}
