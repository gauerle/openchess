import type { Summary as SessionSummary } from '../drill';

interface SummaryProps {
  summary: SessionSummary;
}

/** The end of a session: cards reviewed, learned and failed, and when the next card is due. */
export function Summary({ summary }: SummaryProps) {
  const rows: [label: string, value: number, testId: string][] = [
    ['Reviewed', summary.reviewed, 'reviewed'],
    ['Learned', summary.learned, 'learned'],
    ['Failed', summary.failed, 'failed'],
  ];
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Session summary</h1>
      {summary.reviewed + summary.learned + summary.failed === 0 && <p>Nothing to study now.</p>}
      <dl className="grid w-fit grid-cols-[auto_auto] gap-x-6 gap-y-1">
        {rows.map(([label, value, testId]) => (
          <div key={testId} className="contents">
            <dt className="text-stone-600">{label}</dt>
            <dd data-testid={testId} className="font-semibold tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {summary.nextDue && <p>{summary.nextDue}</p>}
      <p>
        <a href="#/" className="text-amber-800 underline">
          Back home
        </a>
      </p>
    </section>
  );
}
