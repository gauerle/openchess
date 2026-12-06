import {
  openingDataFromRows,
  type MoveRow,
  type OpeningData,
  type PositionRow,
} from '@opening-trainer/core';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';

/** True when the bytes start with the gzip magic bytes 1f 8b. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** sql.js with its wasm file served by Vite. */
function browserSql(): Promise<SqlJsStatic> {
  return initSqlJs({ locateFile: () => sqlWasmUrl });
}

/** The bundle schema this app reads (meta `schema_version`, written by the pipeline). */
const SCHEMA_VERSION = '1';

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new Error('The bundle is not a valid gzip file');
  }
}

/**
 * Fetches a bundle and reads it into opening data. The file is gzip, but a server may send it
 * already decompressed (Content-Encoding: gzip), so raw SQLite is accepted too. Rejects a bundle
 * whose meta `schema_version` is not the one this app reads.
 */
export async function loadBundle(
  url: string,
  sql: () => Promise<SqlJsStatic> = browserSql,
): Promise<OpeningData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The bundle could not be downloaded (HTTP ${response.status})`);
  const fetched = new Uint8Array(await response.arrayBuffer());
  const bytes = isGzip(fetched) ? await gunzip(fetched) : fetched;
  const SQL = await sql();
  const db = new SQL.Database(bytes);
  try {
    const rows = <T>(query: string): T[] => (db.exec(query)[0]?.values ?? []) as T[];
    const meta = rows<[string, string]>('SELECT key, value FROM meta');
    const version = meta.find(([key]) => key === 'schema_version')?.[1];
    if (version !== SCHEMA_VERSION) {
      const found = version === undefined ? 'no schema version' : `schema version ${version}`;
      throw new Error(`The bundle has ${found}; this app reads version ${SCHEMA_VERSION}`);
    }
    return openingDataFromRows(
      meta,
      rows<PositionRow>('SELECT key, games, eval_cp, eval_mate, eval_depth FROM positions'),
      rows<MoveRow>('SELECT from_key, uci, san, to_key, games, white, draws, black FROM moves'),
    );
  } finally {
    db.close();
  }
}
