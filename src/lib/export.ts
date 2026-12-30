import { CATEGORY_META } from './categories';
import { entriesCsv, type CsvRow } from './core/csv';
import type { LedgerState } from './ledger/model';

/** Spreadsheet rows for one household: expenses and settlements, newest first. */
export function ledgerCsv(state: LedgerState, householdId: string): string {
  const nameOf = (id: string) => state.members.find((m) => m.id === id)?.name ?? 'Unknown';
  const rows: CsvRow[] = [
    ...state.expenses
      .filter((e) => e.householdId === householdId && !e.deletedAt)
      .map((e) => ({
        date: e.date,
        kind: 'Expense',
        note: e.note,
        category: CATEGORY_META[e.categoryId].label,
        account: `Paid by ${nameOf(e.paidBy)}`,
        amountPaise: e.amountPaise,
      })),
    ...state.settlements
      .filter((s) => s.householdId === householdId && !s.deletedAt)
      .map((s) => ({
        date: s.date,
        kind: 'Settlement',
        note: `${nameOf(s.from)} paid ${nameOf(s.to)}`,
        category: '',
        account: s.method.toUpperCase(),
        amountPaise: s.paise,
      })),
  ];
  rows.sort((a, b) => b.date.localeCompare(a.date));
  return entriesCsv(rows);
}

/** Starts a browser download of a text file. */
export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
