import type { EcoLine } from './parse';

/** Lower case without accents, so "grunfeld" matches "Grünfeld". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The named lines matching `query`. A line matches when its ECO code starts with the query
 * (e.g. "B2", any case) or its name contains the query (case- and accent-insensitive). Ranked: code
 * match, then name starts with the query, then name contains it; then fewer moves; ties keep the
 * input order. At most `limit` lines.
 */
export function searchEco(lines: readonly EcoLine[], query: string, limit = Infinity): EcoLine[] {
  const q = fold(query.trim());
  if (q === '') return [];
  const ranked: { line: EcoLine; rank: number }[] = [];
  for (const line of lines) {
    const name = fold(line.name);
    if (line.eco.toLowerCase().startsWith(q)) ranked.push({ line, rank: 0 });
    else if (name.startsWith(q)) ranked.push({ line, rank: 1 });
    else if (name.includes(q)) ranked.push({ line, rank: 2 });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.line.sans.length - b.line.sans.length);
  return ranked.slice(0, limit).map((r) => r.line);
}
