import { err, ok, type Result } from '../result';

const HEADER = 'eco\tname\tpgn';

/** One named line from lichess-org/chess-openings. */
export interface EcoLine {
  eco: string;
  name: string;
  /** Movetext as written upstream, e.g. `1. e4 e5 2. Nf3`. */
  pgn: string;
  sans: string[];
  /** Where the line came from; `line` is 1-based and the header is line 1. */
  source: { file: string; line: number };
}

export interface EcoParseError {
  file: string;
  line: number;
  reason: string;
}

/** The SAN moves of a movetext, without move numbers. */
export function sansFromMovetext(pgn: string): string[] {
  return pgn.split(/\s+/).filter((token) => token !== '' && !/^\d+\.+$/.test(token));
}

/** Parses one upstream TSV file (`eco`, `name`, `pgn` columns). */
export function parseEcoTsv(text: string, file: string): Result<EcoLine[], EcoParseError> {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (rows[0] !== HEADER) return err({ file, line: 1, reason: `expected header "${HEADER}"` });
  const lines: EcoLine[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row === '') continue;
    const fields = row.split('\t');
    if (fields.length !== 3) {
      return err({ file, line: i + 1, reason: `expected 3 tab-separated fields, found ${fields.length}` });
    }
    const [eco, name, pgn] = fields as [string, string, string];
    const sans = sansFromMovetext(pgn);
    if (sans.length === 0) return err({ file, line: i + 1, reason: 'line has no moves' });
    lines.push({ eco, name, pgn, sans, source: { file, line: i + 1 } });
  }
  return ok(lines);
}
