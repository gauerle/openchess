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

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Fetches a bundle and reads it into opening data. The file is gzip, but a server may send it
 * already decompressed (Content-Encoding: gzip), so raw SQLite is accepted too.
 */
export async function loadBundle(
  url: string,
  sql: () => Promise<SqlJsStatic> = browserSql,
): Promise<OpeningData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the bundle ${url}: ${response.status}`);
  const fetched = new Uint8Array(await response.arrayBuffer());
  const bytes = isGzip(fetched) ? await gunzip(fetched) : fetched;
  const SQL = await sql();
  const db = new SQL.Database(bytes);
  try {
    const rows = <T>(query: string): T[] => (db.exec(query)[0]?.values ?? []) as T[];
    return openingDataFromRows(
      rows<[string, string]>('SELECT key, value FROM meta'),
      rows<PositionRow>('SELECT key, games, eval_cp, eval_mate, eval_depth FROM positions'),
      rows<MoveRow>('SELECT from_key, uci, san, to_key, games, white, draws, black FROM moves'),
    );
  } finally {
    db.close();
  }
}
