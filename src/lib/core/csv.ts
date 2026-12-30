export type CsvRow = {
  date: string;
  kind: string;
  note: string;
  category: string;
  account: string;
  amountPaise: number;
};

/** Quotes a CSV cell and neutralizes spreadsheet formula injection with a leading apostrophe. */
export function csvEscape(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const CSV_HEADER = ['Date', 'Type', 'Note', 'Category', 'Account', 'Amount (INR)'];

/** CSV with a UTF-8 BOM so Excel opens it correctly. */
export function entriesCsv(rows: CsvRow[]): string {
  const lines = [
    CSV_HEADER,
    ...rows.map((r) => [
      r.date,
      r.kind,
      r.note,
      r.category,
      r.account,
      (r.amountPaise / 100).toFixed(2),
    ]),
  ];
  const body = lines.map((line) => line.map(csvEscape).join(',')).join('\r\n');
  return `\ufeff${body}`;
}
