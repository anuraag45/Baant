import type { DraftExpense } from '../core/statementImport';
import { addExpense } from './actions';
import type { CategoryId, LedgerState, SplitSpec } from './model';

/** Turning statement drafts into reviewable rows, and adding the chosen ones as one batch. */

/** Categories that usually mean spending the flat shares. The rest start switched off. */
export const SHARED_CATEGORIES: readonly CategoryId[] = ['rent', 'groceries', 'food', 'utilities', 'internet', 'househelp'];

export type ImportRow = {
  importKey: string;
  date: string;
  note: string;
  amountPaise: number;
  categoryId: CategoryId;
  /** True when the row will be added. False means mine only, so it is skipped. */
  include: boolean;
  paidBy: string;
  /** Who shares it. Empty means everyone in the household. */
  splitIds: string[];
  /** Already in the ledger from an earlier import. Never added again. */
  alreadyAdded: boolean;
  /** Looks like a UPI payment. */
  upi: boolean;
};

export function looksLikeUpi(note: string): boolean {
  return /\bupi\b|[\w.-]+@[a-z]{2,}/i.test(note);
}

/** "UPI-SWIGGY-swiggy@icici-4012" becomes "Swiggy". Other notes are tidied and kept. */
export function friendlyNote(note: string): string {
  const text = note.replace(/\s+/g, ' ').trim();
  if (!looksLikeUpi(text)) {
    return text;
  }
  const parts = text
    .split(/[-/]/)
    .map((p) => p.trim())
    .filter((p) => p && !/^(upi|dr|cr|ib|mob|pos)$/i.test(p) && !/@/.test(p) && !/^[\d\s]+$/.test(p));
  const best = parts[0];
  if (!best) {
    return text;
  }
  return best
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Keys of imported lines already in the ledger (removed expenses do not count). */
export function importedKeys(state: LedgerState, householdId: string): Set<string> {
  return new Set(
    state.expenses
      .filter((e) => e.householdId === householdId && !e.deletedAt && e.importKey)
      .map((e) => e.importKey as string),
  );
}

/** A person-to-person UPI payment (a name, not a shop) is rarely shared spending. */
function isPersonTransfer(draft: DraftExpense): boolean {
  return draft.categoryId === 'other' && looksLikeUpi(draft.note);
}

export function planRows(state: LedgerState, householdId: string, drafts: DraftExpense[], meId: string): ImportRow[] {
  const known = importedKeys(state, householdId);
  return drafts.map((d) => {
    const alreadyAdded = known.has(d.importKey);
    const sharedLooking = SHARED_CATEGORIES.includes(d.categoryId) && !isPersonTransfer(d);
    return {
      importKey: d.importKey,
      date: d.date,
      note: friendlyNote(d.note),
      amountPaise: d.amountPaise,
      categoryId: d.categoryId,
      include: sharedLooking && !alreadyAdded,
      paidBy: meId,
      splitIds: [],
      alreadyAdded,
      upi: looksLikeUpi(d.note),
    };
  });
}

export function isSharedLooking(row: ImportRow): boolean {
  return SHARED_CATEGORIES.includes(row.categoryId) && !(row.categoryId === 'other' && row.upi);
}

export function selectedRows(rows: ImportRow[]): ImportRow[] {
  return rows.filter((r) => r.include && !r.alreadyAdded);
}

export function selectedTotal(rows: ImportRow[]): number {
  return selectedRows(rows).reduce((sum, r) => sum + r.amountPaise, 0);
}

export type ImportOutcome = { state: LedgerState; added: number; duplicates: number; totalPaise: number };

/**
 * Adds every selected row as an import expense. Rows whose importKey is already in the ledger
 * (or repeated in the batch) are skipped, so running the same import twice adds nothing.
 * Throws, leaving the state untouched, if any row is invalid.
 */
export function addImportBatch(state: LedgerState, householdId: string, rows: ImportRow[]): ImportOutcome {
  const seen = importedKeys(state, householdId);
  let next = state;
  let added = 0;
  let duplicates = 0;
  let totalPaise = 0;
  for (const row of rows) {
    if (!row.include) {
      continue;
    }
    if (row.alreadyAdded || seen.has(row.importKey)) {
      duplicates++;
      continue;
    }
    const split: SplitSpec = { mode: 'equal', memberIds: row.splitIds };
    next = addExpense(next, {
      householdId,
      date: row.date,
      note: row.note,
      amountPaise: row.amountPaise,
      paidBy: row.paidBy,
      split,
      categoryId: row.categoryId,
      source: 'import',
      importKey: row.importKey,
    }).state;
    seen.add(row.importKey);
    added++;
    totalPaise += row.amountPaise;
  }
  return { state: next, added, duplicates, totalPaise };
}
