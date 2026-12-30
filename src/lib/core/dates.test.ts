import { describe, expect, it } from 'vitest';
import { addMonthsAnchored, daysBetween, financialYear, formatDate, localDate } from './dates';

describe('financialYear', () => {
  it('uses the April boundary', () => {
    expect(financialYear('2026-03-31')).toBe('FY 2025-26');
    expect(financialYear('2026-04-01')).toBe('FY 2026-27');
  });

  it('handles the century rollover', () => {
    expect(financialYear('2099-06-01')).toBe('FY 2099-00');
  });
});

describe('addMonthsAnchored', () => {
  it('keeps bill anchor dates around February', () => {
    expect(addMonthsAnchored('2026-01-31', 1, 31)).toBe('2026-02-28');
    expect(addMonthsAnchored('2026-02-28', 1, 31)).toBe('2026-03-31');
  });

  it('clamps to Feb 29 in a leap year', () => {
    expect(addMonthsAnchored('2028-01-31', 1, 31)).toBe('2028-02-29');
  });

  it('defaults the anchor to the date day and crosses years', () => {
    expect(addMonthsAnchored('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonthsAnchored('2026-01-15', -2)).toBe('2025-11-15');
  });
});

describe('daysBetween', () => {
  it('counts 60 calendar days', () => {
    expect(daysBetween('2026-01-01', '2026-03-02')).toBe(60);
  });

  it('is negative when the end is earlier', () => {
    expect(daysBetween('2026-03-02', '2026-03-01')).toBe(-1);
  });
});

describe('localDate and formatDate', () => {
  it('formats a local date without timezone shifts', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('formats for en-IN', () => {
    expect(formatDate('2026-01-05')).toBe('5 Jan 2026');
  });
});
