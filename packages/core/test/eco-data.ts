import { readFileSync } from 'node:fs';
import { parseEcoTsv, type EcoLine } from '../src/index';

export const ecoFiles = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'] as const;

/** Reads and parses the vendored ECO files (test-only: `core` itself never touches the disk). */
export function loadVendoredEco(): EcoLine[] {
  return ecoFiles.flatMap((file) => {
    const text = readFileSync(new URL(`../data/eco/${file}`, import.meta.url), 'utf8');
    const parsed = parseEcoTsv(text, file);
    if (!parsed.ok) throw new Error(`${parsed.error.file}:${parsed.error.line}: ${parsed.error.reason}`);
    return parsed.value;
  });
}
