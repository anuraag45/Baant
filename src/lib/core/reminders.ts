import { daysBetween } from './dates';
import type { LedgerRecords } from '@/lib/ledger/model';

/** Shared by the reminder job on the server and the app badge on the phone. */

/**
 * How many days this person has had an unpaid share: the oldest live expense someone else paid
 * for them that is newer than the last payment they recorded. Null when there is none.
 */
export function owesSinceDays(records: LedgerRecords, memberId: string, today: string): number | null {
  let lastPaid = '';
  for (const s of records.settlements) {
    if (!s.deletedAt && s.from === memberId && s.date > lastPaid) {
      lastPaid = s.date;
    }
  }
  let oldest: string | null = null;
  for (const e of records.expenses) {
    if (e.deletedAt || e.paidBy === memberId || e.date <= lastPaid) {
      continue;
    }
    if (e.shares.some((s) => s.memberId === memberId && s.paise > 0) && (oldest === null || e.date < oldest)) {
      oldest = e.date;
    }
  }
  return oldest === null ? null : daysBetween(oldest, today);
}
