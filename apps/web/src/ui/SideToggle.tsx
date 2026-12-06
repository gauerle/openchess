import type { Side } from '@opening-trainer/core';

interface SideToggleProps {
  label: string;
  side: Side;
  onChange: (side: Side) => void;
}

const SIDES: { side: Side; name: string }[] = [
  { side: 'white', name: 'White' },
  { side: 'black', name: 'Black' },
];

/** Two buttons choosing White or Black. */
export function SideToggle({ label, side, onChange }: SideToggleProps) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span className="text-sm text-stone-600">{label}</span>
      {SIDES.map((s) => (
        <button
          key={s.side}
          type="button"
          aria-pressed={side === s.side}
          onClick={() => onChange(s.side)}
          className={`rounded border px-3 py-1 ${side === s.side ? 'border-amber-700 bg-amber-100 font-medium' : 'border-stone-300 hover:bg-stone-100'}`}
        >
          {s.name}
        </button>
      ))}
    </div>
  );
}
