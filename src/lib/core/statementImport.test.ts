import { describe, expect, it } from 'vitest';
import { draftsFromStatement, validateStatement, type Statement } from './statementImport';

function statement(): Statement {
  return {
    format: 'baant-statements-v1',
    accounts: [{ bank: 'HDFC', openingPaise: 100_000, closingPaise: 100_000 - 45_000 - 120_000 + 500_000, count: 4 }],
    transactions: [
      { bank: 'HDFC', date: '2025-03-01', debitPaise: 45_000, creditPaise: 0, balancePaise: 55_000, note: 'UPI-SWIGGY-1234' },
      { bank: 'HDFC', date: '2025-03-02', debitPaise: 0, creditPaise: 500_000, balancePaise: 555_000, note: 'Salary' },
      { bank: 'HDFC', date: '2025-03-03', debitPaise: 120_000, creditPaise: 0, balancePaise: 435_000, note: 'BESCOM electricity' },
      { bank: 'HDFC', date: '2025-03-04', debitPaise: 0, creditPaise: 1, balancePaise: 435_001, note: '' },
    ],
  };
}

function fixClosing(s: Statement): Statement {
  s.accounts[0]!.closingPaise = 435_001;
  return s;
}

describe('draftsFromStatement', () => {
  it('turns debits into categorized drafts and skips credits', () => {
    const result = draftsFromStatement(fixClosing(statement()));
    expect(result.drafts.map((d) => [d.date, d.amountPaise, d.categoryId])).toEqual([
      ['2025-03-01', 45_000, 'food'],
      ['2025-03-03', 120_000, 'utilities'],
    ]);
    expect(result.skippedCredits).toBe(2);
    expect(result.drafts.every((d) => d.source === 'import')).toBe(true);
    expect(new Set(result.drafts.map((d) => d.importKey)).size).toBe(2);
  });

  it('accepts the Hisaab format name', () => {
    const s = fixClosing(statement());
    s.format = 'hisaab-statements-v1';
    expect(draftsFromStatement(s).drafts).toHaveLength(2);
  });

  it('rejects a bad running balance', () => {
    const s = fixClosing(statement());
    s.transactions[2]!.balancePaise = 435_100;
    expect(() => draftsFromStatement(s)).toThrow(/HDFC: running balance does not reconcile/);
  });

  it('rejects a bad closing balance', () => {
    const s = statement();
    s.accounts[0]!.closingPaise = 1;
    expect(() => draftsFromStatement(s)).toThrow(/closing balance/);
  });

  it('rejects wrong counts, bad rows, bad dates and wrong formats', () => {
    const wrongCount = fixClosing(statement());
    wrongCount.accounts[0]!.count = 3;
    expect(() => validateStatement(wrongCount)).toThrow(/count/);

    const both = fixClosing(statement());
    both.transactions[0]!.creditPaise = 5;
    expect(() => validateStatement(both)).toThrow(/Invalid transaction/);

    const fractional = fixClosing(statement());
    fractional.transactions[0]!.debitPaise = 450.5;
    expect(() => validateStatement(fractional)).toThrow(/Invalid transaction/);

    const badDate = fixClosing(statement());
    badDate.transactions[0]!.date = '01/03/2025';
    expect(() => validateStatement(badDate)).toThrow(/Invalid transaction/);

    expect(() => validateStatement({ format: 'other' })).toThrow(/statement file/);
    expect(() => validateStatement(null)).toThrow(/statement file/);
  });

  it('skips matched own-account transfers and validates matches', () => {
    const s: Statement = {
      format: 'baant-statements-v1',
      accounts: [
        { bank: 'HDFC', openingPaise: 100_000, closingPaise: 50_000, count: 1 },
        { bank: 'SBI', openingPaise: 0, closingPaise: 50_000, count: 1 },
      ],
      transactions: [
        { bank: 'HDFC', date: '2025-03-01', debitPaise: 50_000, creditPaise: 0, balancePaise: 50_000, note: 'NEFT 123456789012' },
        { bank: 'SBI', date: '2025-03-01', debitPaise: 0, creditPaise: 50_000, balancePaise: 50_000, note: 'NEFT 123456789012' },
      ],
      matches: [{ debitIndex: 0, creditIndex: 1 }],
    };
    const out = draftsFromStatement(s);
    expect(out.drafts).toEqual([]);
    expect(out.skippedTransfers).toBe(2);
    expect(() => draftsFromStatement({ ...s, matches: [{ debitIndex: 1, creditIndex: 0 }] })).toThrow(
      /transfer match/,
    );
  });
});
