import { describe, expect, it } from 'vitest';
import { amountToPaise, displayAmount, keypadPress, paiseToAmountText } from './amount';
import { ledgerCsv } from './export';
import { addExpense, addMember, createHousehold } from './ledger/actions';
import { emptyState } from './ledger/model';
import { deleteRecurring, markRecurringPaid, renameHousehold, updateMemberContact, updateRecurring } from './ledger/manage';
import { addRecurring } from './ledger/recurring';
import { sampleState } from './ledger/sample';
import { monthSummary, myBalanceSummary } from './ledger/selectors';
import { nudgeHref, nudgeMessage } from './messages';
import { recapSentences } from './recap';

function type(keys: string): string {
  return [...keys].reduce((text, key) => keypadPress(text, key), '');
}

describe('amount keypad', () => {
  it('builds amounts without floats', () => {
    expect(amountToPaise(type('450'))).toBe(45000);
    expect(amountToPaise(type('112.5'))).toBe(11250);
    expect(amountToPaise(type('0.07'))).toBe(7);
    expect(amountToPaise(type('19.99'))).toBe(1999);
    expect(amountToPaise('')).toBe(0);
  });
  it('limits decimals, leading zeros and repeated dots', () => {
    expect(type('1.234')).toBe('1.23');
    expect(type('007')).toBe('7');
    expect(type('1..2')).toBe('1.2');
    expect(type('.5')).toBe('0.5');
    expect(keypadPress('12', 'back')).toBe('1');
    expect(keypadPress('', 'back')).toBe('');
  });
  it('round trips and groups in the Indian style', () => {
    expect(paiseToAmountText(12050)).toBe('120.5');
    expect(paiseToAmountText(12000)).toBe('120');
    expect(paiseToAmountText(7)).toBe('0.07');
    expect(displayAmount('1234567')).toBe('12,34,567');
    expect(displayAmount('')).toBe('0');
    expect(displayAmount('5.')).toBe('5.');
  });
});

function flat() {
  const created = createHousehold(emptyState(), { name: 'Flat', myName: 'Aman' }, { now: '2025-06-01T00:00:00Z' });
  let s = created.state;
  const riya = addMember(s, { householdId: created.household.id, name: 'Riya' });
  s = riya.state;
  return { s, householdId: created.household.id, me: created.me!.id, riya: riya.member.id };
}

describe('manage', () => {
  it('renames and validates contacts', () => {
    const f = flat();
    expect(renameHousehold(f.s, f.householdId, ' Home ').households[0]!.name).toBe('Home');
    expect(() => renameHousehold(f.s, f.householdId, ' ')).toThrow();
    const ok = updateMemberContact(f.s, f.riya, { upiId: 'riya@ybl', phone: '98765 43210' });
    expect(ok.members.find((m) => m.id === f.riya)).toMatchObject({ upiId: 'riya@ybl', phone: '9876543210' });
    expect(() => updateMemberContact(f.s, f.riya, { upiId: 'nope', phone: '' })).toThrow(/UPI/);
    expect(() => updateMemberContact(f.s, f.riya, { upiId: '', phone: '123' })).toThrow(/mobile/);
    const cleared = updateMemberContact(ok, f.riya, { upiId: '', phone: '' });
    expect(cleared.members.find((m) => m.id === f.riya)!.upiId).toBeUndefined();
  });

  it('marks a bill paid early, once per due date, and advances it', () => {
    const f = flat();
    const { state, recurring } = addRecurring(f.s, {
      householdId: f.householdId,
      name: 'Rent',
      amountPaise: 1000000,
      firstDue: '2025-07-31',
      paidBy: f.me,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'rent',
    });
    const paid = markRecurringPaid(state, recurring.id);
    expect(paid.expenses).toHaveLength(1);
    expect(paid.expenses[0]!.date).toBe('2025-07-31');
    expect(paid.recurring[0]!.nextDue).toBe('2025-08-31');
    const again = markRecurringPaid(paid, recurring.id);
    expect(again.recurring[0]!.nextDue).toBe('2025-09-30');
  });

  it('edits and soft-deletes a bill', () => {
    const f = flat();
    const { state, recurring } = addRecurring(f.s, {
      householdId: f.householdId,
      name: 'Wifi',
      amountPaise: 80000,
      firstDue: '2025-07-05',
      paidBy: f.me,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'internet',
    });
    const edited = updateRecurring(state, recurring.id, {
      amountPaise: 90000,
      split: { mode: 'shares', weights: [{ memberId: f.me, weight: 3 }, { memberId: f.riya, weight: 2 }] },
    });
    expect(edited.recurring[0]).toMatchObject({ amountPaise: 90000 });
    expect(() => updateRecurring(state, recurring.id, { amountPaise: 0 })).toThrow();
    expect(deleteRecurring(edited, recurring.id).recurring[0]!.deletedAt).toBeDefined();
  });
});

describe('sample data', () => {
  it('is a valid ledger with a non-zero balance for me', () => {
    const s = sampleState(emptyState(), '2025-06-15', '2025-06-15T05:00:00Z');
    expect(s.members).toHaveLength(4);
    expect(s.recurring).toHaveLength(2);
    const h = s.households[0]!;
    const summary = myBalanceSummary(s, h.id, s.deviceMemberId!);
    expect(summary.status).not.toBe('settled');
  });
});

describe('messages, recap and export', () => {
  it('writes polite nudges in English and Hinglish', () => {
    expect(nudgeMessage('Riya', 30000, 'Flat 4B', 'english')).toContain('₹300');
    expect(nudgeMessage('Riya', 30000, 'Flat 4B', 'hinglish')).toContain('baaki');
    expect(nudgeHref('98765 43210', 'hi')).toBe('https://wa.me/919876543210?text=hi');
    expect(nudgeHref('+91 98765 43210', 'hi')).toBe('https://wa.me/919876543210?text=hi');
    expect(nudgeHref(undefined, 'hi')).toBe('https://wa.me/?text=hi');
  });

  it('summarises a month in plain language', () => {
    const f = flat();
    const add = (state: typeof f.s, date: string, rupees: number, categoryId: 'rent' | 'food') =>
      addExpense(state, {
        householdId: f.householdId,
        date,
        note: categoryId,
        amountPaise: rupees * 100,
        paidBy: f.me,
        split: { mode: 'equal', memberIds: [] },
        categoryId,
      }).state;
    let s = add(f.s, '2025-05-10', 1000, 'food');
    s = add(s, '2025-06-01', 7000, 'rent');
    s = add(s, '2025-06-10', 1180, 'food');
    const lines = recapSentences(monthSummary(s, f.householdId, '2025-06'));
    expect(lines[0]).toBe('Rent and food were 100% of ₹8,180.');
    expect(lines).toContain('Food rose 18%.');
    expect(recapSentences(monthSummary(s, f.householdId, '2025-01'))).toEqual(['No shared spending yet this month.']);
  });

  it('exports expenses safely as CSV', () => {
    const f = flat();
    const s = addExpense(f.s, {
      householdId: f.householdId,
      date: '2025-06-01',
      note: '=HYPERLINK("x")',
      amountPaise: 12345,
      paidBy: f.me,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'other',
    }).state;
    const csv = ledgerCsv(s, f.householdId);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('123.45');
  });
});
