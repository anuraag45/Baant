import { describe, expect, it } from 'vitest';
import { CATEGORY_IDS } from './ledger/model';
import { categorize } from './categorize';

describe('categorize', () => {
  it.each([
    ['Swiggy order', 'food'],
    ['zomato', 'food'],
    ['Biryani and chai', 'food'],
    ['Blinkit', 'groceries'],
    ['Zepto 14 items', 'groceries'],
    ['BigBasket weekly', 'groceries'],
    ['Swiggy Instamart', 'groceries'],
    ['milk packets', 'groceries'],
    ['Ola to office', 'travel'],
    ['Uber airport', 'travel'],
    ['Rapido', 'travel'],
    ['IRCTC tatkal tickets', 'travel'],
    ['redBus Goa', 'travel'],
    ['Petrol', 'travel'],
    ['Jio recharge', 'utilities'],
    ['Airtel postpaid', 'utilities'],
    ['BESCOM bill', 'utilities'],
    ['Tata Power', 'utilities'],
    ['gas cylinder', 'utilities'],
    ['ACT Fibernet', 'internet'],
    ['wifi bill', 'internet'],
    ['broadband', 'internet'],
    ['maid salary', 'househelp'],
    ['bai', 'househelp'],
    ['dhobi', 'househelp'],
    ['Urban Company cleaning', 'househelp'],
    ['March rent', 'rent'],
    ['Security deposit', 'rent'],
    ['Netflix', 'fun'],
    ['BookMyShow tickets', 'fun'],
  ])('%s -> %s', (text, expected) => {
    const result = categorize(text);
    expect(result.categoryId).toBe(expected);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('gives exact keywords the highest confidence', () => {
    expect(categorize('swiggy').confidence).toBe(0.98);
    expect(categorize('swiggy order').confidence).toBeLessThan(0.98);
  });

  it('is case and punctuation insensitive', () => {
    expect(categorize('  ZOMATO!!! ').categoryId).toBe('food');
    expect(categorize('Dominos, pizza.').categoryId).toBe('food');
  });

  it('scores ambiguous short words lower than brand names', () => {
    expect(categorize('auto').confidence).toBeLessThan(categorize('uber').confidence);
  });

  it('matches whole words only', () => {
    expect(categorize('rental').categoryId).toBe('other');
    expect(categorize('abus').categoryId).toBe('other');
  });

  it('returns other with zero confidence for unknown or empty text', () => {
    expect(categorize('qwerty zzz')).toEqual({ categoryId: 'other', confidence: 0 });
    expect(categorize('')).toEqual({ categoryId: 'other', confidence: 0 });
    expect(categorize('a')).toEqual({ categoryId: 'other', confidence: 0 });
  });

  it('ignores US merchants', () => {
    for (const text of ['Walmart', 'Starbucks', 'Costco']) {
      expect(categorize(text).categoryId).toBe('other');
    }
  });

  it('only returns known category ids', () => {
    for (const text of ['swiggy', 'rent', 'x', 'jio', 'netflix']) {
      expect(CATEGORY_IDS).toContain(categorize(text).categoryId);
    }
  });
});
