import type { OpeningData } from '@opening-trainer/core';
import { dataLine } from '../data/meta';

interface HomeProps {
  data: OpeningData;
}

export function Home({ data }: HomeProps) {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Today</h1>
      <p className="text-sm text-stone-600">{dataLine(data.meta)}</p>
      <p>
        <a href="#/openings" className="text-amber-800 underline">
          Pick an opening
        </a>
      </p>
    </section>
  );
}
