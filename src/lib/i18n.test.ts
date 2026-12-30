import { describe, expect, it } from 'vitest';
import { translator } from './i18n';

describe('translator', () => {
  it('fills variables in both languages', () => {
    expect(translator('english')('row.owesYou', { amount: '₹100' })).toBe('owes you ₹100');
    expect(translator('hinglish')('row.owesYou', { amount: '₹100' })).toBe('tumhe dega ₹100');
    expect(translator('hinglish')('home.plan', { n: 3 })).toBe('Sab 3 payments mein barabar karo');
  });

  it('has no em dashes and uses the same placeholders in both languages', () => {
    const en = translator('english');
    const hi = translator('hinglish');
    const vars = { amount: '#AMT#', n: '#N#' };
    for (const key of ['row.owesYou', 'row.youOwe', 'home.plan', 'home.get', 'tab.add', 'home.settledLine'] as const) {
      const a = en(key, vars);
      const b = hi(key, vars);
      expect(a + b).not.toContain('\u2014');
      expect(a.match(/#\w+#/g)).toEqual(b.match(/#\w+#/g));
    }
  });
});
