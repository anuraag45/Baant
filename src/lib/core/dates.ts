/** Dates are local calendar days stored as YYYY-MM-DD strings. */

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function parseDate(iso: string): [number, number, number] {
  const [y = 0, m = 0, d = 0] = iso.split('-').map(Number);
  return [y, m, d];
}

export function localDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}-${month}-${day}`;
}

export function formatDate(iso: string): string {
  const [y, m, d] = parseDate(iso);
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
}

/** Indian financial year runs April to March, e.g. "FY 2025-26". */
export function financialYear(date: string): string {
  const [y, m] = parseDate(date);
  const start = m >= 4 ? y : y - 1;
  return `FY ${start}-${String(start + 1).slice(-2)}`;
}

/**
 * Adds months while keeping a day-of-month anchor, clamped to the last day of
 * the target month (31st -> Feb 28). The anchor defaults to the date's own day.
 */
export function addMonthsAnchored(date: string, months: number, anchor?: number): string {
  const [y, m, d] = parseDate(date);
  const day = anchor ?? d;
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const year = target.getFullYear();
  const month = pad2(target.getMonth() + 1);
  return `${year}-${month}-${pad2(Math.min(day, lastDay))}`;
}

const MS_PER_DAY = 86_400_000;

export function daysBetween(start: string, end: string): number {
  const [sy, sm, sd] = parseDate(start);
  const [ey, em, ed] = parseDate(end);
  const diff = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  return Math.round(diff / MS_PER_DAY);
}
