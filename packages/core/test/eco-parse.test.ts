import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEcoTsv, sansFromMovetext } from '../src/index';
import { loadVendoredEco } from './eco-data';

describe('parseEcoTsv', () => {
  it('parses a row into its code, name, movetext and SAN moves', () => {
    const text = 'eco\tname\tpgn\nA00\tAmar Opening: Paris Gambit\t1. Nh3 d5 2. g3 e5 3. f4\n';
    expect(parseEcoTsv(text, 'a.tsv')).toEqual({
      ok: true,
      value: [
        {
          eco: 'A00',
          name: 'Amar Opening: Paris Gambit',
          pgn: '1. Nh3 d5 2. g3 e5 3. f4',
          sans: ['Nh3', 'd5', 'g3', 'e5', 'f4'],
          source: { file: 'a.tsv', line: 2 },
        },
      ],
    });
  });
});

describe('parseEcoTsv errors', () => {
  it('rejects a file whose header is not eco, name, pgn', () => {
    expect(parseEcoTsv('code\tname\tmoves\nA00\tAmar Opening\t1. Nh3\n', 'x.tsv')).toMatchObject({
      ok: false,
      error: { file: 'x.tsv', line: 1 },
    });
  });

  it('rejects a row without 3 fields, naming its line', () => {
    const text = 'eco\tname\tpgn\nA00\tAmar Opening\t1. Nh3\nA00\t1. Nh3\n';
    expect(parseEcoTsv(text, 'x.tsv')).toMatchObject({ ok: false, error: { file: 'x.tsv', line: 3 } });
  });

  it('rejects a row with no moves, naming its line', () => {
    const text = 'eco\tname\tpgn\nA00\tAmar Opening\t1. Nh3\nA00\tNo moves\t \n';
    expect(parseEcoTsv(text, 'x.tsv')).toMatchObject({ ok: false, error: { file: 'x.tsv', line: 3 } });
  });
});

describe('parseEcoTsv line endings', () => {
  it('parses CRLF line endings and trailing blank lines the same as LF', () => {
    const text = readFileSync(new URL('../data/eco/a.tsv', import.meta.url), 'utf8');
    const crlf = text.replace(/\n/g, '\r\n') + '\r\n\r\n';
    expect(parseEcoTsv(crlf, 'a.tsv')).toEqual(parseEcoTsv(text, 'a.tsv'));
  });

  it('parses a file that starts with a UTF-8 byte-order mark the same as one without', () => {
    const text = readFileSync(new URL('../data/eco/a.tsv', import.meta.url), 'utf8');
    expect(parseEcoTsv('\uFEFF' + text, 'a.tsv')).toEqual(parseEcoTsv(text, 'a.tsv'));
  });
});

describe('vendored ECO data', () => {
  const lines = loadVendoredEco();

  it('loads all 3,865 lines', () => {
    expect(lines).toHaveLength(3865);
  });

  it('has the expected number of lines per file', () => {
    const perFile = Object.fromEntries(
      ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'].map((f) => [f, lines.filter((l) => l.source.file === f).length]),
    );
    expect(perFile).toEqual({ 'a.tsv': 823, 'b.tsv': 781, 'c.tsv': 1250, 'd.tsv': 644, 'e.tsv': 367 });
  });

  it('starts with the first row of a.tsv', () => {
    expect(lines[0]).toEqual({
      eco: 'A00',
      name: 'Amar Opening',
      pgn: '1. Nh3',
      sans: ['Nh3'],
      source: { file: 'a.tsv', line: 2 },
    });
  });
});

describe('sansFromMovetext', () => {
  it('drops move numbers, including the black-to-move form', () => {
    expect(sansFromMovetext('1. e4 e5 2. Nf3 Nc6 3... a6')).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'a6']);
  });
});
