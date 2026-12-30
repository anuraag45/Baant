import { describe, expect, it } from 'vitest';
import { loanDuePaise, loanInterestPaise, type Loan } from './loans';

const lent: Loan = {
  id: 'l',
  personId: 'p',
  direction: 'lent',
  principalPaise: 1000000,
  outstandingPrincipalPaise: 1000000,
  monthlyRateBps: 200,
  startDate: '2026-01-01',
  payments: [],
};

describe('loanDuePaise', () => {
  it('matches the 10,000 rupee vector at 60 days and after a 4,000 repayment', () => {
    expect(loanDuePaise(lent, '2026-03-02')).toBe(1040000);
    const paid = { ...lent, payments: [{ date: '2026-03-02', amountPaise: 400000 }] };
    expect(loanDuePaise(paid, '2026-03-02')).toBe(640000);
  });

  it('keeps a 100 rupee friend IOU interest-free and accepts part repayment', () => {
    const iou: Loan = {
      ...lent,
      principalPaise: 10000,
      outstandingPrincipalPaise: 10000,
      monthlyRateBps: 0,
      interestFree: true,
    };
    expect(loanDuePaise(iou, '2026-03-02')).toBe(10000);
    const part = { ...iou, payments: [{ date: '2026-02-01', amountPaise: 3000 }] };
    expect(loanDuePaise(part, '2026-03-02')).toBe(7000);
  });

  it('never goes below zero on an interest-free overpayment', () => {
    const iou: Loan = {
      ...lent,
      principalPaise: 100,
      interestFree: true,
      payments: [{ date: '2026-02-01', amountPaise: 500 }],
    };
    expect(loanDuePaise(iou, '2026-03-01')).toBe(0);
  });

  it('ignores payments dated after the as-of date', () => {
    const later = { ...lent, payments: [{ date: '2026-06-01', amountPaise: 400000 }] };
    expect(loanDuePaise(later, '2026-03-02')).toBe(1040000);
  });
});

describe('loanInterestPaise', () => {
  it('returns accrued interest only', () => {
    expect(loanInterestPaise(lent, '2026-03-02')).toBe(40000);
  });
});
