import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import initSqlJs from 'sql.js';
import { openingDataFromRows, type MoveRow, type OpeningData, type PositionRow } from '../src/index';

const bundleUrl = new URL('../../../data/bundles/2025-09-800-rapid.sqlite.gz', import.meta.url);
const SQL = await initSqlJs();

let cached: OpeningData | undefined;

/** Reads the committed bundle (test-only: `core` itself never touches the disk). Loaded once per test file. */
export function loadBundleData(): OpeningData {
  if (cached) return cached;
  const db = new SQL.Database(gunzipSync(readFileSync(bundleUrl)));
  try {
    const rows = <T>(sql: string): T[] => (db.exec(sql)[0]?.values ?? []) as T[];
    cached = openingDataFromRows(
      rows<[string, string]>('SELECT key, value FROM meta'),
      rows<PositionRow>('SELECT key, games, eval_cp, eval_mate, eval_depth FROM positions'),
      rows<MoveRow>('SELECT from_key, uci, san, to_key, games, white, draws, black FROM moves'),
    );
    return cached;
  } finally {
    db.close();
  }
}
