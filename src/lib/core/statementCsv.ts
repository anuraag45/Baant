import { validateStatement, type Statement, type StatementRow } from './statementImport';

/**
 * Reads the CSV a bank or UPI app gives you into a Statement. Runs on the phone: the text is
 * never sent anywhere. Handles the common Indian layouts:
 * - HDFC: Date, Narration, Chq./Ref.No., Value Dt, Withdrawal Amt., Deposit Amt., Closing Balance
 * - ICICI: Transaction Date, Transaction Remarks, Withdrawal Amount (INR), Deposit Amount (INR), Balance (INR)
 * - SBI: Txn Date, Description, Debit, Credit, Balance
 * - Generic Date, Narration, Debit, Credit, Balance
 * - UPI app exports with one Amount column and a Dr/Cr, Type or sign
 * Files with a balance column must reconcile row by row. Files without one are accepted but
 * flagged as unchecked.
 */

export const MAX_STATEMENT_CHARS = 600_000;
export const MAX_STATEMENT_ROWS = 3000;

export class StatementParseError extends Error {}

export type ParsedStatement = {
  statement: Statement;
  /** True when running balances were checked. False for files with no balance column. */
  verified: boolean;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function splitCsv(text: string): string[][] {
  const clean = text.replace(/^\ufeff/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = ['\t', ';', ','].reduce(
    (best, d) => (firstLine.split(d).length > firstLine.split(best).length ? d : best),
    ',',
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') {
        i++;
      }
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

/** Accepts 2025-03-01, 01/03/2025, 01-03-25, 1 Mar 2025, 01-Mar-2025. Day comes first. */
export function parseStatementDate(raw: string): string | null {
  const text = raw.trim().replace(/[,]/g, ' ').replace(/\s+/g, ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  const valid = (y: number, m: number, d: number) => {
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
      ? `${y}-${pad(m)}-${pad(d)}`
      : null;
  };
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(text);
  if (m) {
    return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T].*)?$/.exec(text);
  if (m) {
    return valid(year(m[3]!), Number(m[2]), Number(m[1]));
  }
  m = /^(\d{1,2})[ /.-]([A-Za-z]{3})[a-z]*[ /.-](\d{4}|\d{2})(?:[ T].*)?$/.exec(text);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.toLowerCase()) + 1;
    return month > 0 ? valid(year(m[3]!), month, Number(m[1])) : null;
  }
  return null;
}

/** Returns signed paise, null for blank, NaN-like failures as undefined. */
function parseAmount(raw: string): number | null | undefined {
  let text = raw.trim();
  if (text === '' || text === '-') {
    return null;
  }
  let negative = false;
  if (/\d\s*(dr|debit)\.?$/i.test(text)) {
    negative = true;
  }
  text = text.replace(/(cr|dr|credit|debit)\.?$/i, '').replace(/(?:₹|rs\.?|inr)/gi, '').replace(/[,\s]/g, '');
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  const m = /^(\d+)(?:\.(\d{1,2})\d*)?$/.exec(text);
  if (!m) {
    return undefined;
  }
  const paise = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(paise)) {
    return undefined;
  }
  return negative ? -paise : paise;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim();

type Columns = {
  date: number;
  note: number;
  debit: number;
  credit: number;
  amount: number;
  kind: number;
  balance: number;
  status: number;
};

function findColumns(header: string[]): Columns | null {
  const names = header.map(norm);
  const find = (test: (n: string) => boolean) => names.findIndex(test);
  const date = find((n) => /\bdate\b|\bdt\b/.test(n) && !/value/.test(n));
  const dateAny = date >= 0 ? date : find((n) => /\bdate\b|\bdt\b/.test(n));
  const note = find((n) => /narration|description|particulars|remarks|details|payee|merchant|paid to|to from|name/.test(n));
  const debit = find((n) => !n.includes('/') && /^(debit|withdrawal|withdrawals|dr)\b|withdrawal|debit amount|paid out/.test(n));
  const credit = find((n) => !n.includes('/') && /^(credit|deposit|deposits|cr)\b|deposit|credit amount|paid in/.test(n));
  const balance = find((n) => /balance/.test(n));
  const amount = find((n) => /^amount\b|^txn amount|^transaction amount|^amount \(/.test(n));
  const kind = find((n) => /^(type|dr\/cr|dr cr|cr\/dr|transaction type|txn type|debit\/credit|debit credit)$/.test(n));
  const status = find((n) => /^status$|transaction status/.test(n));
  if (dateAny < 0 || note < 0) {
    return null;
  }
  const hasSplit = debit >= 0 && credit >= 0;
  if (!hasSplit && amount < 0) {
    return null;
  }
  return { date: dateAny, note, debit: hasSplit ? debit : -1, credit: hasSplit ? credit : -1, amount, kind, balance, status };
}

type Line = { date: string; note: string; debit: number; credit: number; balance: number | null };

function reconcile(lines: Line[]): Statement | null {
  const first = lines[0]!;
  const opening = (first.balance as number) - first.credit + first.debit;
  const rows: StatementRow[] = lines.map((l) => ({
    bank: 'Statement',
    date: l.date,
    debitPaise: l.debit,
    creditPaise: l.credit,
    balancePaise: l.balance as number,
    note: l.note,
  }));
  const statement: Statement = {
    format: 'baant-statements-v1',
    accounts: [{ bank: 'Statement', openingPaise: opening, closingPaise: lines[lines.length - 1]!.balance as number, count: rows.length }],
    transactions: rows,
  };
  try {
    return validateStatement(statement);
  } catch {
    return null;
  }
}

export function parseStatementCsv(text: string): ParsedStatement {
  if (text.length > MAX_STATEMENT_CHARS) {
    throw new StatementParseError('That file is too big. Try one month at a time.');
  }
  const table = splitCsv(text);
  let headerAt = -1;
  let cols: Columns | null = null;
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    cols = findColumns(table[i]!);
    if (cols) {
      headerAt = i;
      break;
    }
  }
  if (!cols || headerAt < 0) {
    throw new StatementParseError(
      'I could not find the columns. A statement needs a Date, a Narration or Description, and Debit and Credit (or Amount).',
    );
  }
  const body = table.slice(headerAt + 1);
  if (body.length > MAX_STATEMENT_ROWS) {
    throw new StatementParseError('That file has too many rows. Try one month at a time.');
  }

  const lines: Line[] = [];
  for (const cells of body) {
    const dateText = cells[cols.date] ?? '';
    const date = parseStatementDate(dateText);
    if (!date) {
      // Footers, opening balance lines and summaries have no real date. A dated-looking
      // text that does not parse is a layout problem worth telling the person about.
      if (/\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(dateText)) {
        throw new StatementParseError(`I could not read the date "${dateText}".`);
      }
      continue;
    }
    if (cols.status >= 0 && /fail|declin|revers|cancel|pending/i.test(cells[cols.status] ?? '')) {
      continue;
    }
    let debit = 0;
    let credit = 0;
    if (cols.debit >= 0) {
      const d = parseAmount(cells[cols.debit] ?? '');
      const c = parseAmount(cells[cols.credit] ?? '');
      if (d === undefined || c === undefined) {
        throw new StatementParseError(`I could not read an amount on ${date}.`);
      }
      debit = Math.abs(d ?? 0);
      credit = Math.abs(c ?? 0);
    } else {
      const a = parseAmount(cells[cols.amount] ?? '');
      if (a === undefined) {
        throw new StatementParseError(`I could not read an amount on ${date}.`);
      }
      const kind = cols.kind >= 0 ? (cells[cols.kind] ?? '').toLowerCase() : '';
      const isDebit = /^(dr|debit|paid|sent|withdraw)/.test(kind) || (kind === '' && (a ?? 0) < 0);
      const isCredit = /^(cr|credit|received|deposit)/.test(kind) || (kind === '' && (a ?? 0) > 0);
      const value = Math.abs(a ?? 0);
      if (isDebit) {
        debit = value;
      } else if (isCredit) {
        credit = value;
      } else if (value > 0) {
        throw new StatementParseError(`I could not tell if the amount on ${date} was paid or received.`);
      }
    }
    if (debit === 0 && credit === 0) {
      continue;
    }
    if (debit > 0 && credit > 0) {
      throw new StatementParseError(`A row on ${date} has both a debit and a credit.`);
    }
    const balance = cols.balance >= 0 ? parseAmount(cells[cols.balance] ?? '') : null;
    if (balance === undefined) {
      throw new StatementParseError(`I could not read a balance on ${date}.`);
    }
    lines.push({ date, note: (cells[cols.note] ?? '').replace(/\s+/g, ' ').trim(), debit, credit, balance });
  }

  if (lines.length === 0) {
    throw new StatementParseError('I found the columns but no transactions in this file.');
  }

  const withBalances = lines.every((l) => l.balance !== null);
  if (!withBalances) {
    // No running balance to check. Build a chain that holds by construction and say it is unchecked.
    let running = 0;
    const rows: StatementRow[] = lines.map((l) => {
      running += l.credit - l.debit;
      return { bank: 'Statement', date: l.date, debitPaise: l.debit, creditPaise: l.credit, balancePaise: running, note: l.note };
    });
    const statement: Statement = {
      format: 'baant-statements-v1',
      accounts: [{ bank: 'Statement', openingPaise: 0, closingPaise: running, count: rows.length }],
      transactions: rows,
    };
    return { statement: validateStatement(statement), verified: false };
  }

  // Banks export oldest first or newest first. Try both orders.
  const ordered = reconcile(lines) ?? reconcile([...lines].reverse());
  if (!ordered) {
    throw new StatementParseError(
      'The balances in this file do not add up, so I cannot trust the amounts. Try downloading it again, or enter the expenses manually.',
    );
  }
  return { statement: ordered, verified: true };
}
