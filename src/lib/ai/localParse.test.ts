import { describe, expect, it } from 'vitest';
import { localParse } from './localParse';

const ctx = { members: ['Aman', 'Riya', 'Sam', 'Arjun Mehta'], meName: 'Aman', today: '2025-06-15' };

function one(text: string) {
  const result = localParse(text, ctx);
  expect(result.drafts).toHaveLength(1);
  return result.drafts[0]!;
}

describe('localParse amounts', () => {
  it('reads a WhatsApp expense with payer verb and split', () => {
    const d = one('Paid 1,250 for Blinkit groceries, split with Riya and Sam');
    expect(d.amountPaise).toBe(125000);
    expect(d.note).toBe('Blinkit groceries');
    expect(d.categoryId).toBe('groceries');
    expect(d.splitWith).toEqual(['Riya', 'Sam']);
    expect(d.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('reads a debit UPI SMS and takes the merchant', () => {
    const d = one('Rs.450.00 debited from A/c XX1234 on 12-06-25 to ZOMATO. UPI Ref 516234987612. Avl bal Rs 12,300.50');
    expect(d.amountPaise).toBe(45000);
    expect(d.note).toBe('Zomato');
    expect(d.date).toBe('2025-06-12');
    expect(d.payer).toBe('me');
    expect(d.categoryId).toBe('food');
    expect(d.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('reads "INR 2,000 sent to" with a VPA', () => {
    const d = one('INR 2,000 sent to rapido@icici via UPI. Ref 123456789012');
    expect(d.amountPaise).toBe(200000);
    expect(d.note).toBe('Rapido');
    expect(d.categoryId).toBe('travel');
  });

  it('reads Indian grouping with the rupee sign', () => {
    expect(one('₹1,25,000 rent for June').amountPaise).toBe(12500000);
    expect(one('₹1,25,000 rent for June').categoryId).toBe('rent');
  });

  it('reads k and lakh suffixes', () => {
    expect(one('Rs 2k wifi bill').amountPaise).toBe(200000);
    expect(one('paid 1.5k for cylinder').amountPaise).toBe(150000);
    expect(one('Rent paid 1.2 lakh').amountPaise).toBe(12000000);
  });

  it('keeps paise from decimals without float drift', () => {
    expect(one('Rs 99.99 chai').amountPaise).toBe(9999);
    expect(one('Rs 0.1 chai').amountPaise).toBe(10);
    expect(one('Rs 1,234.5 snacks').amountPaise).toBe(123450);
  });

  it('reads trailing rupee words and /-', () => {
    expect(one('milk 60 rs').amountPaise).toBe(6000);
    expect(one('Electricity bill 1850/-').amountPaise).toBe(185000);
    expect(one('maid 3000 rupees').amountPaise).toBe(300000);
  });

  it('never reads reference or account numbers as the amount', () => {
    const d = one('Rs.80 debited a/c XX9876 to UBER INDIA UPI Ref 410298376512');
    expect(d.amountPaise).toBe(8000);
  });
});

describe('localParse language and people', () => {
  it('understands Hinglish payer and date', () => {
    const d = one('kal Riya ne 300 diye chai ke liye');
    expect(d.amountPaise).toBe(30000);
    expect(d.date).toBe('2025-06-14');
    expect(d.payer).toBe('Riya');
    expect(d.categoryId).toBe('food');
  });

  it('understands "maine" as me and parso as two days ago', () => {
    const d = one('parso maine 800 ka doodh aur sabzi liya');
    expect(d.payer).toBe('me');
    expect(d.date).toBe('2025-06-13');
    expect(d.amountPaise).toBe(80000);
  });

  it('reads Hinglish names before "ke saath"', () => {
    const d = one('Rs 600 pizza Riya aur Sam ke saath split karo');
    expect(d.splitWith).toEqual(['Riya', 'Sam']);
    expect(d.amountPaise).toBe(60000);
    expect(d.note).toBe('Pizza');
  });

  it('understands "I paid" and today', () => {
    const d = one('I paid Rs 450 for the cylinder today');
    expect(d.payer).toBe('me');
    expect(d.date).toBe('2025-06-15');
    expect(d.note).toBe('Cylinder');
  });

  it('understands "paid by Riya"', () => {
    const d = one('Rs 2,400 electricity paid by Riya');
    expect(d.payer).toBe('Riya');
    expect(d.categoryId).toBe('utilities');
  });

  it('matches a first name to a full member name', () => {
    const d = one('Rs 300 auto split with Arjun');
    expect(d.splitWith).toEqual(['Arjun Mehta']);
    expect(d.categoryId).toBe('travel');
  });

  it('treats the WhatsApp sender as the payer', () => {
    const d = one('[15/06/2025, 10:15 am] Riya: Paid 540 for dinner');
    expect(d.payer).toBe('Riya');
    expect(d.amountPaise).toBe(54000);
    expect(d.note).toBe('Dinner');
  });

  it('understands "split with everyone"', () => {
    const d = one('Spent Rs 900 on movie tickets, split with everyone');
    expect(d.splitWith).toEqual([]);
    expect(d.categoryId).toBe('fun');
  });

  it('reads a written date', () => {
    expect(one('Rs 700 laundry on 3 Jun').date).toBe('2025-06-03');
  });

  it('uses last year for a written date that is still ahead', () => {
    expect(one('Rs 700 laundry on 20 Dec').date).toBe('2024-12-20');
  });
});

describe('localParse edge cases', () => {
  it('returns several drafts for a multi-line paste', () => {
    const r = localParse('Riya: Paid 450 for chai\nSam: paid 1,200 for wifi', ctx);
    expect(r.drafts.map((d) => [d.amountPaise, d.payer])).toEqual([
      [45000, 'Riya'],
      [120000, 'Sam'],
    ]);
  });

  it('flags credit SMS as incoming and makes no draft', () => {
    const r = localParse('Rs 500.00 credited to A/c XX1234 from RAHUL via UPI', ctx);
    expect(r.drafts).toEqual([]);
    expect(r.incoming).toBe(true);
  });

  it('gives low confidence to a bare number so the AI may help', () => {
    const r = localParse('Blinkit 450', ctx);
    expect(r.drafts[0]!.amountPaise).toBe(45000);
    expect(r.confidence).toBeLessThan(0.7);
  });

  it('returns nothing for text with no amount', () => {
    const r = localParse('Riya please pay me back soon', ctx);
    expect(r.drafts).toEqual([]);
    expect(r.confidence).toBe(0);
  });

  it('rejects absurd amounts', () => {
    expect(localParse('Rs 99,99,99,999 flat', ctx).drafts).toEqual([]);
  });
});
