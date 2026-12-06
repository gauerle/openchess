import { useState, type ChangeEvent } from 'react';
import { localDate, now } from '../clock';
import { backupFileName, exportAll, importAll, parseBackup, type Backup as BackupData } from '../data/backup';
import { recordExport } from '../data/last-export';
import { count } from '../data/repertoire-store';
import { errorMessage } from './error-message';

type ImportState =
  | { kind: 'idle' }
  | { kind: 'refused'; file: string; reason: string }
  | { kind: 'ready'; file: string; backup: BackupData }
  | { kind: 'importing'; backup: BackupData }
  | { kind: 'done'; backup: BackupData }
  | { kind: 'failed'; reason: string };

/** Saves `blob` as a download named `name`. */
function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Kept for a minute: some browsers start the download only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What a backup holds, in words. */
function Contents({ backup }: { backup: BackupData }) {
  return (
    <ul className="list-inside list-disc text-sm" data-testid="backup-contents">
      <li>Exported on {localDate(backup.exportedAt)}</li>
      <li>
        {backup.reviewLog.length} review log {backup.reviewLog.length === 1 ? 'entry' : 'entries'}
      </li>
      <li>
        {count(backup.picks.length, 'pick')}
        {backup.picks.length > 0 &&
          `: ${backup.picks.map((p) => `${p.name} (${p.side === 'white' ? 'White' : 'Black'})`).join(', ')}`}
      </li>
      <li>{count(backup.repertoire.length, 'position')} with your moves</li>
      <li>Settings</li>
    </ul>
  );
}

/** The Backup screen: export your data to a file, or replace it with a file's (after asking). */
export function Backup() {
  const [exporting, setExporting] = useState<{ kind: 'busy' | 'done' | 'error'; text: string }>();
  const [state, setState] = useState<ImportState>({ kind: 'idle' });
  const [inputKey, setInputKey] = useState(0);

  const exportNow = () => {
    const at = now();
    setExporting({ kind: 'busy', text: 'Exporting…' });
    exportAll(at).then(
      (blob) => {
        const name = backupFileName(at);
        download(blob, name);
        // Home shows the date of the last export (DIRECTIVES.md 1.16 §10).
        recordExport(at);
        setExporting({ kind: 'done', text: `Saved ${name}.` });
      },
      (error: unknown) => setExporting({ kind: 'error', text: `Could not export: ${errorMessage(error)}` }),
    );
  };

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    file.text().then(
      (text) => {
        const result = parseBackup(text);
        setState(
          result.ok
            ? { kind: 'ready', file: file.name, backup: result.value }
            : { kind: 'refused', file: file.name, reason: result.error },
        );
      },
      (error: unknown) => setState({ kind: 'refused', file: file.name, reason: errorMessage(error) }),
    );
  };

  const reset = () => {
    setState({ kind: 'idle' });
    setInputKey((k) => k + 1);
  };

  const replace = (backup: BackupData) => {
    setState({ kind: 'importing', backup });
    importAll(backup).then(
      () => {
        setState({ kind: 'done', backup });
        setInputKey((k) => k + 1);
      },
      (error: unknown) => setState({ kind: 'failed', reason: errorMessage(error) }),
    );
  };

  return (
    <section className="max-w-xl space-y-8">
      <h1 className="text-2xl font-semibold">Backup</h1>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Export</h2>
        <p className="text-sm text-stone-700">
          Saves your review log, picks, repertoire and settings in one file. Wikibooks excerpts are not included;
          they are fetched again when needed.
        </p>
        <button
          type="button"
          onClick={exportNow}
          disabled={exporting?.kind === 'busy'}
          className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800 disabled:opacity-50"
        >
          Export my data
        </button>
        <p role="status" className={exporting?.kind === 'error' ? 'text-red-700' : 'text-sm text-stone-700'}>
          {exporting?.text}
        </p>
      </div>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Import</h2>
        <p className="text-sm text-stone-700">
          Replaces your review log, picks, repertoire and settings with those in a backup file. You see what the file
          holds before anything changes.
        </p>
        <input
          key={inputKey}
          type="file"
          accept="application/json,.json"
          aria-label="Backup file"
          onChange={choose}
          className="block text-sm"
        />
        <div aria-live="polite" className="space-y-2">
          {state.kind === 'refused' && (
            <p role="alert" className="text-red-700">
              {state.file} cannot be imported: {state.reason}. Your data is unchanged.
            </p>
          )}
          {state.kind === 'ready' && (
            <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3" data-testid="import-question">
              <p className="font-medium">{state.file} holds:</p>
              <Contents backup={state.backup} />
              <p>
                Replace your data with this backup? Your current review log, picks, repertoire and settings will be
                gone; export them first to keep a copy.
              </p>
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => replace(state.backup)}
                  className="rounded bg-amber-700 px-4 py-2 text-white hover:bg-amber-800"
                >
                  Replace my data
                </button>
                <button type="button" onClick={reset} className="text-amber-800 underline">
                  Cancel
                </button>
              </div>
            </div>
          )}
          {state.kind === 'importing' && <p>Importing…</p>}
          {state.kind === 'done' && (
            <p role="status">Your data was replaced with the backup exported on {localDate(state.backup.exportedAt)}.</p>
          )}
          {state.kind === 'failed' && (
            <p role="alert" className="text-red-700">
              Could not import: {state.reason}. Your data is unchanged.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
