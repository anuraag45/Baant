import { describe, expect, it } from 'vitest';
import { parseStatementCsv, parseStatementDate, splitCsv, StatementParseError } from './statementCsv';
import { draftsFromStatement } from './statementImport';
import { BAD_BALANCE_CSV, HDFC_CSV, ICICI_CSV, NEWEST_FIRST_CSV, SAMPLE_CSV, SBI_CSV, UPI_APP_CSV } from './statementFixtures';

describe('parseStatementDate', () => {
  it('reads day-first and ISO dates', () => {
    expect(parseStatementDate('01/03/25')).toBe('2025-03-01');
    expect(parseStatementDate('1-3-2025')).toBe('2025-03-01');
    expect(parseStatementDate('01 Mar 2025')).toBe('2025-03-01');
    expect(parseStatementDate('01-Mar-25')).toBe('2025-03-01');
    expect(parseStatementDate('2025-03-01 10:00:00')).toBe('2025-03-01');
    expect(parseStatementDate('31/02/2025')).toBeNull();
    expect(parseStatementDate('Opening balance')).toBeNull();
  });
});

describe('splitCsv', () => {
  it('handles quotes, escaped quotes, BOM and tabs', () => {
    expect(splitCsv('\ufeffa,b\r\n"x, ""y""",z\n')).toEqual([['a', 'b'], ['x, "y"', 'z']]);
    expect(splitCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('parseStatementCsv', () => {
  it('reads an HDFC statement and checks balances', () => {
    const { statement, verified } = parseStatementCsv(HDFC_CSV);
    expect(verified).toBe(true);
    expect(statement.transactions).toHaveLength(5);
    const out = draftsFromStatement(statement);
    expect(out.drafts.map((d) => [d.amountPaise, d.categoryId])).toEqual([
      [45_000, 'food'],
      [120_000, 'utilities'],
      [250_000, 'other'],
      [68_450, 'groceries'],
    ]);
    expect(out.skippedCredits).toBe(1);
  });

  it('reads ICICI with a preamble and SBI with month names and Dr/Cr style amounts', () => {
    expect(parseStatementCsv(ICICI_CSV).statement.transactions.map((t) => t.date)).toEqual(['2025-03-01', '2025-03-02']);
    const sbi = parseStatementCsv(SBI_CSV);
    expect(sbi.verified).toBe(true);
    expect(sbi.statement.transactions[0]).toMatchObject({ debitPaise: 79_900, balancePaise: 2_020_100 });
  });

  it('accepts newest-first files', () => {
    const { statement, verified } = parseStatementCsv(NEWEST_FIRST_CSV);
    expect(verified).toBe(true);
    expect(statement.transactions.map((t) => t.date)).toEqual(['2025-03-01', '2025-03-02', '2025-03-03']);
  });

  it('reads UPI app exports without balances, skipping failed payments, and flags them unchecked', () => {
    const { statement, verified } = parseStatementCsv(UPI_APP_CSV);
    expect(verified).toBe(false);
    const drafts = draftsFromStatement(statement).drafts;
    expect(drafts.map((d) => d.amountPaise)).toEqual([105_000, 19_900]);
  });

  it('reads the sample file', () => {
    expect(draftsFromStatement(parseStatementCsv(SAMPLE_CSV).statement).drafts).toHaveLength(3);
  });

  it('refuses balances that do not add up, unknown layouts and empty files', () => {
    expect(() => parseStatementCsv(BAD_BALANCE_CSV)).toThrow(/do not add up/);
    expect(() => parseStatementCsv('hello,world\n1,2')).toThrow(StatementParseError);
    expect(() => parseStatementCsv('Date,Narration,Debit,Credit\n')).toThrow(/no transactions/);
    expect(() => parseStatementCsv('x'.repeat(700_000))).toThrow(/too big/);
    expect(() => parseStatementCsv('Date,Narration,Debit,Credit\n01/03/2025,x,abc,')).toThrow(/amount/);
  });
});
