import { replay, type OpeningData, type PositionKey } from '@opening-trainer/core';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { dayStartOffset } from '../clock';
import type { EcoData } from '../data/eco';
import { buildView, settingsDropped, watchStored, type Stored } from '../data/repertoire-store';
import { useReviewLog } from '../data/review-log';
import {
  defaultSettings,
  rangeText,
  saveSettings,
  SETTING_KEYS,
  SETTING_RANGES,
  type Settings as SettingsValues,
} from '../data/settings';
import { sessionSettings } from '../drill';
import { EditFlow } from './edit-flow';
import { errorMessage } from './error-message';
import {
  CARD_SETTINGS,
  followStored,
  formOf,
  invalidFields,
  sameSettings,
  valuesOf,
  type FormState,
} from './settings-form';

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

/** The opening data, while it loads, or the fact that it could not be loaded. */
export type OpeningState = { data: OpeningData; eco: EcoData } | 'loading' | 'error';

/** The stored picks, accepted moves and settings, kept current; `undefined` until read. */
function useStored(): Stored | undefined {
  const [state, setState] = useState<{ stored?: Stored; error?: unknown }>({});
  useEffect(
    () =>
      watchStored(
        (stored) => setState({ stored }),
        (error) => setState({ error }),
      ),
    [],
  );
  if (state.error !== undefined) throw state.error;
  return state.stored;
}

/**
 * The Settings screen: each setting with its range and default, saved through `settings.ts`. A
 * change of coverage, depth or advantage stop that drops learned cards asks first (DIRECTIVES.md
 * 1.15 §4.2); without the opening data those three cannot be checked, so they are not editable.
 */
export function Settings({ opening }: { opening: OpeningState }) {
  const stored = useStored();
  const log = useReviewLog(true);
  const [offset] = useState(dayStartOffset);
  const [state, setState] = useState<FormState>();
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; text: string }>();
  const [saving, setSaving] = useState(false);
  const [, setTick] = useState(0);

  const ready = typeof opening === 'object' ? opening : undefined;
  const cardsLocked = !ready;

  // The repertoire and the learned cards, for the question before a change that drops them.
  const current = useMemo(
    () => ready && stored && { ...stored, ...buildView(ready.data, ready.eco.graph, stored) },
    [ready, stored],
  );
  const states = useMemo(
    () => stored && log && (replay(log, sessionSettings(stored.settings, offset)) as ReadonlyMap<PositionKey, unknown>),
    [stored, log, offset],
  );

  // The flow reads the latest repertoire and learned cards when asked.
  const latest = useRef({ ready, current, states });
  latest.current = { ready, current, states };
  const [flow] = useState(
    () =>
      new EditFlow<SettingsValues>({
        learnedDropped: (next) => {
          const l = latest.current;
          return l.ready && l.current && l.states
            ? settingsDropped(l.ready.data, l.ready.eco.graph, l.current, l.states, next).length
            : 0;
        },
        save: async (next) => {
          await saveSettings(next);
          // The form now stands on what was saved, so the stored change it causes is not news.
          setState((prev) => prev && { ...prev, base: next });
        },
      }),
  );

  useEffect(() => {
    if (!stored) return;
    setState((prev) => {
      const next = followStored(prev, stored.settings);
      return next.stale ? prev : { base: next.base, form: next.form };
    });
  }, [stored]);

  if (!stored || !state) {
    return (
      <Shell>
        <p>Loading your settings…</p>
      </Shell>
    );
  }

  const { form, base } = state;
  const invalid = invalidFields(form);
  const typed = valuesOf(form);
  const stale = !sameSettings(base, stored.settings) && !sameSettings(typed, stored.settings);
  // Without the opening data, the three settings that change the cards keep their stored values.
  const values: SettingsValues = cardsLocked
    ? { ...typed, coverage: stored.settings.coverage, depth: stored.settings.depth, advantageStop: stored.settings.advantageStop }
    : typed;
  const blocked = [...invalid].some((key) => !(cardsLocked && CARD_SETTINGS.includes(key)));
  // While the log or the repertoire is still loading, the question could be skipped: wait.
  const waiting = !cardsLocked && (!current || !states);

  const edit = (key: keyof SettingsValues, value: string) => {
    setStatus(undefined);
    flow.cancel();
    setState({ base, form: { ...form, [key]: value } });
  };

  const run = (action: () => Promise<'saved' | 'asked' | void>) => {
    setStatus(undefined);
    setSaving(true);
    action().then(
      (result) => {
        setSaving(false);
        setTick((t) => t + 1);
        if (result !== 'asked') setStatus({ kind: 'saved', text: 'Saved.' });
      },
      (error: unknown) => {
        setSaving(false);
        setTick((t) => t + 1);
        setStatus({ kind: 'error', text: `Could not save: ${errorMessage(error)}` });
      },
    );
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (blocked || stale || waiting || saving) return;
    run(() => flow.request(values));
  };

  return (
    <Shell>
      <form onSubmit={save} className="space-y-4" noValidate>
        {cardsLocked && opening === 'error' && (
          <p className="text-sm text-red-700">
            Coverage, depth and advantage stop need the opening data, which could not be loaded.
          </p>
        )}
        {SETTING_KEYS.map((key) => {
          const { min, max, step } = SETTING_RANGES[key];
          const id = `setting-${key}`;
          const locked = cardsLocked && CARD_SETTINGS.includes(key);
          const bad = invalid.has(key) && !locked;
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
                value={locked ? String(stored.settings[key]) : form[key]}
                disabled={locked}
                aria-invalid={bad}
                aria-describedby={`${id}-help`}
                onChange={(event) => edit(key, event.target.value)}
                className={`w-32 rounded border px-3 py-1 disabled:bg-stone-100 disabled:text-stone-500 ${bad ? 'border-red-600' : 'border-stone-300'}`}
              />
              <p id={`${id}-help`} className="text-sm text-stone-600">
                {LABELS[key].help} {rangeText(key)}; default {defaultSettings[key]}.
                {bad && <span className="block text-red-700">Out of range: enter {rangeText(key)}.</span>}
              </p>
            </div>
          );
        })}
        <p className="text-sm text-stone-600">
          Changing the coverage goal, depth or advantage stop rebuilds your repertoire. Cards that leave it keep their
          history and come back if you change the setting back.
        </p>
        {stale && (
          <p role="alert" className="text-red-700">
            Settings changed elsewhere;{' '}
            <button
              type="button"
              onClick={() => {
                flow.cancel();
                setStatus(undefined);
                setState({ base: stored.settings, form: formOf(stored.settings) });
              }}
              className="underline"
            >
              reload them
            </button>
          </p>
        )}
        {flow.pending && (
          <div
            role="alertdialog"
            aria-label="Change your settings?"
            data-testid="drop-warning"
            className="space-y-2 rounded border border-red-300 bg-red-50 p-3"
          >
            <p>{flow.pending.text}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => run(() => flow.confirm())}
                disabled={saving}
                className="rounded bg-red-700 px-3 py-1 text-white hover:bg-red-800 disabled:opacity-60"
              >
                Change it
              </button>
              <button
                type="button"
                onClick={() => {
                  flow.cancel();
                  setTick((t) => t + 1);
                }}
                className="rounded border border-stone-300 px-3 py-1 hover:bg-stone-100"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        <div className="flex items-center gap-4">
          <button
            type="submit"
            disabled={blocked || stale || waiting || saving || !!flow.pending}
            className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800 disabled:opacity-50"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setStatus(undefined);
              flow.cancel();
              setState({ base, form: formOf({ ...defaultSettings, ...(cardsLocked ? pickCards(stored.settings) : {}) }) });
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
    </Shell>
  );
}

const pickCards = (s: SettingsValues): Partial<SettingsValues> => ({
  coverage: s.coverage,
  depth: s.depth,
  advantageStop: s.advantageStop,
});

function Shell({ children }: { children: ReactNode }) {
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {children}
    </section>
  );
}
