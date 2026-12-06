import type { EcoLine } from './parse';

/** An ECO code or code prefix as typed: an uppercase letter A–E and up to two digits. */
const CODE_QUERY = /^[A-E]\d{0,2}$/;

/**
 * Lower case without accents or punctuation, so "grunfeld" matches "Grünfeld", "kings gambit"
 * matches "King's Gambit" and "caro kann" matches "Caro-Kann". Apostrophes are dropped, other
 * punctuation becomes a space, and runs of spaces become one.
 */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The named lines matching `query`. A query typed as an ECO code (uppercase letter A–E and up to
 * two digits, e.g. "B2") matches the lines whose code starts with it; any other query matches the
 * lines whose name contains it (case-, accent- and punctuation-insensitive). Ranked: code match,
 * then name starts with the query, then name contains it; then fewer moves; ties keep the input
 * order. At most `limit` lines.
 */
export function searchEco(lines: readonly EcoLine[], query: string, limit = Infinity): EcoLine[] {
  const typed = query.trim();
  const code = CODE_QUERY.test(typed) ? typed : undefined;
  const q = fold(typed);
  if (q === '') return [];
  const ranked: { line: EcoLine; rank: number }[] = [];
  for (const line of lines) {
    const name = fold(line.name);
    if (code !== undefined && line.eco.startsWith(code)) ranked.push({ line, rank: 0 });
    else if (name.startsWith(q)) ranked.push({ line, rank: 1 });
    else if (name.includes(q)) ranked.push({ line, rank: 2 });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.line.sans.length - b.line.sans.length);
  return ranked.slice(0, limit).map((r) => r.line);
}
