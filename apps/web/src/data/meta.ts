import { bandLabel, type OpeningData } from '@opening-trainer/core';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2025-09` → `Sep 2025`; anything else is shown as written. */
function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const name = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && name ? `${name} ${match[1]}` : month;
}

/** Home's data line from the bundle meta, e.g. "Rapid, 800–999, Sep 2025 (from game data)". */
export function dataLine(meta: OpeningData['meta']): string {
  const band = bandLabel(meta);
  const parts = [band.charAt(0).toUpperCase() + band.slice(1)];
  if (meta.month) parts.push(monthLabel(meta.month));
  return `${parts.join(', ')} (from game data)`;
}
