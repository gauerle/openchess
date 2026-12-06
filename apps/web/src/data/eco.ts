import { buildEcoGraph, parseEcoTsv, type EcoGraph, type EcoLine } from '@opening-trainer/core';
import a from '../../../../packages/core/data/eco/a.tsv?raw';
import b from '../../../../packages/core/data/eco/b.tsv?raw';
import c from '../../../../packages/core/data/eco/c.tsv?raw';
import d from '../../../../packages/core/data/eco/d.tsv?raw';
import e from '../../../../packages/core/data/eco/e.tsv?raw';

export interface EcoData {
  lines: EcoLine[];
  graph: EcoGraph;
}

const files: [name: string, text: string][] = [
  ['a.tsv', a],
  ['b.tsv', b],
  ['c.tsv', c],
  ['d.tsv', d],
  ['e.tsv', e],
];

/** Parses the vendored ECO files (packages/core/data/eco) and builds their position graph. */
export function loadEco(): EcoData {
  const lines: EcoLine[] = [];
  for (const [name, text] of files) {
    const parsed = parseEcoTsv(text, name);
    if (!parsed.ok) throw new Error(`${parsed.error.file}:${parsed.error.line}: ${parsed.error.reason}`);
    lines.push(...parsed.value);
  }
  const graph = buildEcoGraph(lines);
  if (!graph.ok) {
    const error = graph.error;
    throw new Error(
      error.kind === 'illegal-move'
        ? `${error.file}:${error.line}: illegal move ${error.san} at ply ${error.ply}`
        : `two ECO lines end at ${error.key}`,
    );
  }
  return { lines, graph: graph.value };
}
