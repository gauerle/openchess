import { searchEco, type EcoLine } from '@opening-trainer/core';
import { useEffect, useMemo, useState } from 'react';
import type { EcoData } from '../data/eco';
import { Board } from './Board';
import { lineFrames } from './line';

const RESULT_LIMIT = 50;
const PLAY_STEP_MS = 500;

interface OpeningsProps {
  eco: EcoData;
}

export function Openings({ eco }: OpeningsProps) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<EcoLine>();
  const matches = useMemo(() => searchEco(eco.lines, query), [eco.lines, query]);
  const results = matches.slice(0, RESULT_LIMIT);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Openings</h1>
      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-2">
          <label className="block">
            <span className="text-sm text-stone-600">Search by name or ECO code</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Sicilian, B20…"
              className="mt-1 w-full rounded border border-stone-300 px-3 py-2"
              autoFocus
            />
          </label>
          {query.trim() !== '' && results.length === 0 && <p className="text-sm text-stone-600">No openings match.</p>}
          {matches.length > results.length && (
            <p className="text-sm text-stone-600">
              Showing {results.length} of {matches.length}
            </p>
          )}
          <ul className="max-h-[60vh] divide-y divide-stone-200 overflow-y-auto">
            {results.map((line) => (
              <li key={`${line.source.file}:${line.source.line}`}>
                <button
                  type="button"
                  onClick={() => setSelected(line)}
                  aria-current={line === selected ? 'true' : undefined}
                  className={`w-full px-2 py-2 text-left hover:bg-stone-100 ${line === selected ? 'bg-amber-100' : ''}`}
                >
                  <span className="mr-2 font-mono text-sm text-stone-500">{line.eco}</span>
                  <span>{line.name}</span>
                  <span className="block text-sm text-stone-500">{line.pgn}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {selected && <LineView key={`${selected.source.file}:${selected.source.line}`} eco={eco} line={selected} />}
      </div>
    </section>
  );
}

interface LineViewProps {
  eco: EcoData;
  line: EcoLine;
}

/** True when the user asks for less motion: the line is then shown at its final position, not played. */
function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The selected line on a board: it plays through once (or opens at its final position when the
 * user asks for reduced motion), then each move can be stepped to.
 */
function LineView({ eco, line }: LineViewProps) {
  const frames = useMemo(() => lineFrames(eco.graph, line.sans), [eco.graph, line.sans]);
  const last = frames.length - 1;
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [ply, setPly] = useState(() => (playing ? 0 : last));

  useEffect(() => {
    if (!playing) return;
    if (ply >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setPly((p) => p + 1), PLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, ply, last]);

  const goTo = (p: number) => {
    setPlaying(false);
    setPly(Math.max(0, Math.min(last, p)));
  };
  const frame = frames[ply] ?? frames[0]!;

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-medium">
        <span className="mr-2 font-mono text-stone-500">{line.eco}</span>
        {line.name}
      </h2>
      <Board fen={frame.fen} lastMove={frame.lastMove} />
      <div className="flex gap-2">
        <button type="button" onClick={() => goTo(0)} className="rounded border px-3 py-1" aria-label="Start">
          {'⏮\uFE0E'}
        </button>
        <button type="button" onClick={() => goTo(ply - 1)} className="rounded border px-3 py-1" aria-label="Back">
          {'◀\uFE0E'}
        </button>
        <button type="button" onClick={() => goTo(ply + 1)} className="rounded border px-3 py-1" aria-label="Forward">
          {'▶\uFE0E'}
        </button>
        <button type="button" onClick={() => goTo(last)} className="rounded border px-3 py-1" aria-label="End">
          {'⏭\uFE0E'}
        </button>
      </div>
      <ol className="flex flex-wrap gap-x-1 text-sm">
        {line.sans.slice(0, last).map((san, i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => goTo(i + 1)}
              className={`rounded px-1 ${i + 1 === ply ? 'bg-amber-200' : 'hover:bg-stone-100'}`}
            >
              {i % 2 === 0 ? `${i / 2 + 1}. ` : ''}
              {san}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
