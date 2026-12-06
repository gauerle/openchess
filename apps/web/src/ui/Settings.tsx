import { useEffect, useState, type FormEvent } from 'react';
import {
  defaultSettings,
  rangeText,
  readSettings,
  saveSettings,
  SETTING_KEYS,
  SETTING_RANGES,
  validSetting,
  type Settings as SettingsValues,
} from '../data/settings';
import { errorMessage } from './error-message';

const LABELS: Record<keyof SettingsValues, { label: string; help: string }> = {
  coverage: {
    label: 'Coverage goal: 1 in N games',
    help: 'Positions reached less often than 1 in N games at your level are left out.',
  },
  newPerDay: { label: 'New cards a day', help: 'How many new positions you learn each day.' },
  sessionSize: { label: 'Session size', help: 'Due positions in one session.' },
  retention: {
    label: 'Target retention',
    help: 'The share of reviews you aim to remember; higher means shorter intervals.',
  },
  depth: { label: 'Repertoire depth', help: 'Your moves per line before it stops.' },
  lessonLength: { label: 'Lesson length', help: 'Your moves per lesson.' },
  advantageStop: {
    label: 'Advantage stop (%)',
    help: 'A line stops once your expected score at your level reaches this.',
  },
};

type Form = Record<keyof SettingsValues, string>;

const formOf = (s: SettingsValues): Form =>
  Object.fromEntries(SETTING_KEYS.map((key) => [key, String(s[key])])) as Form;

const valuesOf = (form: Form): SettingsValues => {
  const values = { ...defaultSettings };
  for (const key of SETTING_KEYS) values[key] = Number(form[key]);
  return values;
};

/** The Settings screen: each setting with its range and default, saved through `settings.ts`. */
export function Settings() {
  const [form, setForm] = useState<Form>();
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string }>();
  const [readError, setReadError] = useState<unknown>();

  useEffect(() => {
    let stopped = false;
    readSettings().then(
      (s) => !stopped && setForm(formOf(s)),
      (error: unknown) => !stopped && setReadError(error),
    );
    return () => {
      stopped = true;
    };
  }, []);
  if (readError !== undefined) throw readError;

  const values = form && valuesOf(form);
  const invalid = new Set(
    form ? SETTING_KEYS.filter((key) => form[key].trim() === '' || !validSetting(key, values?.[key])) : [],
  );

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!values || invalid.size > 0) return;
    setStatus(undefined);
    saveSettings(values).then(
      () => setStatus({ kind: 'saved', text: 'Saved.' }),
      (error: unknown) => setStatus({ kind: 'error', text: `Could not save: ${errorMessage(error)}` }),
    );
  };

  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {!form ? (
        <p>Loading your settings…</p>
      ) : (
        <form onSubmit={save} className="space-y-4" noValidate>
          {SETTING_KEYS.map((key) => {
            const { min, max, step } = SETTING_RANGES[key];
            const id = `setting-${key}`;
            return (
              <div key={key} className="space-y-1">
                <label htmlFor={id} className="block font-medium">
                  {LABELS[key].label}
                </label>
                <input
                  id={id}
                  type="number"
                  inputMode="decimal"
                  min={min}
                  max={max}
                  step={step}
                  value={form[key]}
                  aria-invalid={invalid.has(key)}
                  aria-describedby={`${id}-help`}
                  onChange={(event) => {
                    setStatus(undefined);
                    setForm({ ...form, [key]: event.target.value });
                  }}
                  className={`w-32 rounded border px-3 py-1 ${invalid.has(key) ? 'border-red-600' : 'border-stone-300'}`}
                />
                <p id={`${id}-help`} className="text-sm text-stone-600">
                  {LABELS[key].help} {rangeText(key)}; default {defaultSettings[key]}.
                  {invalid.has(key) && <span className="block text-red-700">Out of range: enter {rangeText(key)}.</span>}
                </p>
              </div>
            );
          })}
          <p className="text-sm text-stone-600">
            Changing the coverage goal, depth or advantage stop rebuilds your repertoire. Cards that leave it keep
            their history and come back if you change the setting back.
          </p>
          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={invalid.size > 0}
              className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setStatus(undefined);
                setForm(formOf(defaultSettings));
              }}
              className="text-amber-800 underline"
            >
              Back to the defaults
            </button>
            <p role="status" className={status?.kind === 'error' ? 'text-red-700' : 'text-stone-700'}>
              {status?.text}
            </p>
          </div>
        </form>
      )}
    </section>
  );
}
