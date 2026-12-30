import { categorize } from '../categorize';
import type { CategoryId } from '../ledger/model';

/**
 * Bank statement reconciliation adapted from Hisaab. A statement is trusted only when
 * every running balance reconciles, then debits become draft expenses for the user to
 * review. Credits and matched own-account transfers are not shared spending and are skipped.
 */

export type StatementRow = {
  bank: string;
  date: string;
  debitPaise: number;
  creditPaise: number;
  balancePaise: number;
  note: string;
};

export type Statement = {
  format: string;
  accounts: { bank: string; openingPaise: number; closingPaise: number; count: number }[];
  transactions: StatementRow[];
  /** Pairs of own-account transfer rows (debit in one bank, credit in another). */
  matches?: { debitIndex: number; creditIndex: number }[];
};

export type DraftExpense = {
  /** Stable key so importing the same statement twice can be detected. */
  importKey: string;
  date: string;
  note: string;
  amountPaise: number;
  categoryId: CategoryId;
  /** Local categorizer confidence 0..1. */
  confidence: number;
  source: 'import';
};

export type StatementImportResult = {
  drafts: DraftExpense[];
  skippedCredits: number;
  skippedTransfers: number;
};

export const STATEMENT_FORMATS = ['baant-statements-v1', 'hisaab-statements-v1'];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Small stable text hash (djb2, base 36) for building import keys. */
function textHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/**
 * Key from what is on the line (date, amount, narration), not its position, so the same
 * line is recognized in a re-download or an overlapping month. `occurrence` tells apart
 * identical lines on one day (two chai payments of the same amount).
 */
export function statementRowKey(row: StatementRow, occurrence: number): string {
  const note = row.note.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `imp:${row.date}:${row.debitPaise}:${textHash(note)}:${occurrence}`;
}

/** Throws when the file is not a statement or any balance does not reconcile. */
export function validateStatement(raw: unknown): Statement {
  const statement = raw as Statement | null;
  if (
    !statement ||
    !STATEMENT_FORMATS.includes(statement.format) ||
    !Array.isArray(statement.accounts) ||
    !Array.isArray(statement.transactions)
  ) {
    throw new Error('Choose a statement file.');
  }

  for (const account of statement.accounts) {
    let balance = account.openingPaise;
    const rows = statement.transactions.filter((r) => r.bank === account.bank);
    if (!Number.isSafeInteger(balance) || rows.length !== account.count) {
      throw new Error('Statement count is incorrect.');
    }
    for (const row of rows) {
      const invalid =
        !Number.isSafeInteger(row.debitPaise) ||
        !Number.isSafeInteger(row.creditPaise) ||
        row.debitPaise < 0 ||
        row.creditPaise < 0 ||
        Boolean(row.debitPaise) === Boolean(row.creditPaise) ||
        !DATE_PATTERN.test(row.date);
      if (invalid) {
        throw new Error('Invalid transaction.');
      }
      balance += row.creditPaise - row.debitPaise;
      if (balance !== row.balancePaise) {
        throw new Error(`${account.bank}: running balance does not reconcile.`);
      }
    }
    if (balance !== account.closingPaise) {
      throw new Error(`${account.bank}: closing balance does not reconcile.`);
    }
  }
  if (statement.transactions.some((r) => !statement.accounts.some((a) => a.bank === r.bank))) {
    throw new Error('Transaction account is missing.');
  }
  return statement;
}

/** Validates a statement and turns its debits into draft expenses, oldest first. */
export function draftsFromStatement(raw: unknown): StatementImportResult {
  const statement = validateStatement(raw);
  const transferRows = new Set<number>();

  for (const match of statement.matches ?? []) {
    const debit = statement.transactions[match.debitIndex];
    const credit = statement.transactions[match.creditIndex];
    const valid =
      debit &&
      credit &&
      !transferRows.has(match.debitIndex) &&
      !transferRows.has(match.creditIndex) &&
      debit.bank !== credit.bank &&
      debit.date === credit.date &&
      debit.debitPaise > 0 &&
      debit.debitPaise === credit.creditPaise;
    if (!valid) {
      throw new Error('Invalid transfer match.');
    }
    transferRows.add(match.debitIndex);
    transferRows.add(match.creditIndex);
  }

  const drafts: DraftExpense[] = [];
  const seen = new Map<string, number>();
  let skippedCredits = 0;
  statement.transactions.forEach((row, index) => {
    if (transferRows.has(index)) {
      return;
    }
    if (row.creditPaise > 0) {
      skippedCredits++;
      return;
    }
    const base = statementRowKey(row, 0);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    const note = row.note.trim() || 'Bank transaction';
    const guess = categorize(note);
    drafts.push({
      importKey: statementRowKey(row, occurrence),
      date: row.date,
      note,
      amountPaise: row.debitPaise,
      categoryId: guess.categoryId,
      confidence: guess.confidence,
      source: 'import',
    });
  });
  drafts.sort((a, b) => a.date.localeCompare(b.date) || a.importKey.localeCompare(b.importKey));
  return { drafts, skippedCredits, skippedTransfers: transferRows.size };
}
