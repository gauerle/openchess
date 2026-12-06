import initSqlJs from 'sql.js';
import { describe, expect, it, vi } from 'vitest';
import { isGzip, loadBundle } from './bundle';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';
const sqlite = () => initSqlJs();

/** A tiny bundle with the bundle's three tables. */
async function sqliteBytes(): Promise<Uint8Array> {
  const SQL = await sqlite();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE positions (key TEXT PRIMARY KEY, games INTEGER, eval_cp INTEGER, eval_mate INTEGER, eval_depth INTEGER);
    CREATE TABLE moves (from_key TEXT, uci TEXT, san TEXT, to_key TEXT, games INTEGER, white INTEGER, draws INTEGER, black INTEGER);
    INSERT INTO meta VALUES ('time_control', 'rapid'), ('rating_band', '800-1000'), ('month', '2025-09');
    INSERT INTO positions VALUES ('${START}', 100, 20, NULL, 30), ('${AFTER_E4}', 60, NULL, NULL, NULL);
    INSERT INTO moves VALUES ('${START}', 'e2e4', 'e4', '${AFTER_E4}', 60, 30, 5, 25);
  `);
  const bytes = db.export();
  db.close();
  return bytes;
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function serve(bytes: Uint8Array) {
  const fetch = vi.fn(async () => new Response(bytes as BodyInit));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('isGzip', () => {
  it('recognises the gzip magic bytes 1f 8b', () => {
    expect(isGzip(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]))).toBe(true);
  });

  it('does not take a SQLite file for gzip', () => {
    expect(isGzip(new TextEncoder().encode('SQLite format 3\0'))).toBe(false);
  });

  it('does not take a file shorter than two bytes for gzip', () => {
    expect(isGzip(new Uint8Array([0x1f]))).toBe(false);
  });
});

describe('loadBundle', () => {
  it('reads a gzip bundle into opening data', async () => {
    const fetch = serve(await gzip(await sqliteBytes()));
    const data = await loadBundle('bundle.sqlite.gz', sqlite);
    expect(fetch).toHaveBeenCalledWith('bundle.sqlite.gz');
    expect(data.meta).toEqual({ time_control: 'rapid', rating_band: '800-1000', month: '2025-09' });
    expect(data.positions.get(START as never)?.moves.map((m) => m.san)).toEqual(['e4']);
    expect(data.positions.get(START as never)?.evaluation).toEqual({ cp: 20, depth: 30 });
  });

  it('reads a bundle the server already decompressed (Content-Encoding: gzip)', async () => {
    serve(await sqliteBytes());
    const data = await loadBundle('bundle.sqlite.gz', sqlite);
    expect(data.positions.size).toBe(2);
  });

  it('fails with the status when the bundle cannot be fetched', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));
    await expect(loadBundle('bundle.sqlite.gz', sqlite)).rejects.toThrow('404');
  });
});
