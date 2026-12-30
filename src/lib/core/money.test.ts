import { describe, expect, it } from 'vitest';
import { formatCompact, formatMoney, toPaise } from './money';

describe('toPaise', () => {
  it('converts paise accurately', () => {
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(toPaise(19.99)).toBe(1999);
  });

  it('rounds half paise up', () => {
    expect(toPaise(1.005)).toBe(101);
    expect(toPaise(0.004)).toBe(0);
  });

  it('rejects non-finite and oversized amounts', () => {
    expect(() => toPaise(Number.NaN)).toThrow('valid amount');
    expect(() => toPaise(Infinity)).toThrow('valid amount');
    expect(() => toPaise(1e20)).toThrow('too large');
  });
});

describe('formatMoney', () => {
  it('uses Indian grouping and hides zero paise', () => {
    expect(formatMoney(123456700)).toBe('\u20B912,34,567');
    expect(formatMoney(11250)).toBe('\u20B9112.50');
  });

  it('shows a minus sign for negatives', () => {
    expect(formatMoney(-30000)).toBe('\u2212\u20B9300');
  });

  it('adds a plus sign only when asked and positive', () => {
    expect(formatMoney(500, { sign: true })).toBe('+\u20B95');
    expect(formatMoney(0, { sign: true })).toBe('\u20B90');
  });

  it('supports Rs and no-symbol output', () => {
    expect(formatMoney(234000, { symbol: 'rs' })).toBe('Rs 2,340');
    expect(formatMoney(-80050, { symbol: 'rs' })).toBe('\u2212Rs 800.50');
    expect(formatMoney(12345600, { symbol: 'none' })).toBe('1,23,456');
  });

  it('rejects fractional paise', () => {
    expect(() => formatMoney(10.5)).toThrow('whole paise');
  });
});

describe('formatCompact', () => {
  it('formats lakh and crore values', () => {
    expect(formatCompact(45000000)).toContain('4.5 L');
    expect(formatCompact(1250000000)).toContain('1.25 Cr');
  });

  it('falls back to full format below a lakh', () => {
    expect(formatCompact(9999900)).toBe('\u20B999,999');
    expect(formatCompact(-45000000)).toBe('\u2212\u20B94.5 L');
  });
});
