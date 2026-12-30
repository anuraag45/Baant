import { describe, expect, it } from 'vitest';
import { csvEscape, entriesCsv } from './csv';

describe('csvEscape', () => {
  it('neutralizes CSV formula injection', () => {
    expect(csvEscape('=1+1')).toBe("'=1+1");
    expect(csvEscape('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvEscape('-5')).toBe("'-5");
  });

  it('quotes commas, quotes and newlines', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('a\nb')).toBe('"a\nb"');
  });

  it('leaves plain text alone', () => {
    expect(csvEscape('Rent')).toBe('Rent');
  });
});

describe('entriesCsv', () => {
  it('writes a BOM, header, CRLF rows and rupee amounts', () => {
    const csv = entriesCsv([
      {
        date: '2026-01-05',
        kind: 'expense',
        note: '=cmd',
        category: 'rent',
        account: 'Home',
        amountPaise: 1250050,
      },
    ]);
    expect(csv).toBe(
      '\ufeffDate,Type,Note,Category,Account,Amount (INR)\r\n2026-01-05,expense,\'=cmd,rent,Home,12500.50',
    );
  });
});
