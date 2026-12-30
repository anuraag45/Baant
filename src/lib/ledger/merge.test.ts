import { describe, expect, it } from 'vitest';
import { addExpense, addMember, createHousehold, deleteExpense, editExpense } from './actions';
import { mergeIntoState, mergeLedgers, sharedRecords } from './merge';
import { emptyState, type LedgerRecords, type LedgerState } from './model';

const T1 = '2025-03-01T10:00:00.000Z';
const T2 = '2025-03-02T10:00:00.000Z';
const T3 = '2025-03-03T10:00:00.000Z';

function base(): LedgerState {
  const c = createHousehold(emptyState(), { name: 'Flat', myName: 'Me' }, { now: T1, id: 'hh' });
  const r = addMember(c.state, { householdId: 'hh', name: 'Riya' }, { now: T1, id: 'riya' });
  return addExpense(
    r.state,
    {
      householdId: 'hh',
      date: '2025-03-01',
      note: 'Milk',
      amountPaise: 1_000,
      paidBy: 'riya',
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'groceries',
    },
    { now: T1, id: 'e1' },
  ).state;
}

function variantA(): LedgerState {
  return editExpense(base(), 'e1', { note: 'Milk (A)' }, { now: T2 });
}
function variantB(): LedgerState {
  const s = addExpense(
    base(),
    {
      householdId: 'hh',
      date: '2025-03-02',
      note: 'Eggs',
      amountPaise: 600,
      paidBy: 'riya',
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'groceries',
    },
    { now: T2, id: 'e2' },
  ).state;
  return editExpense(s, 'e1', { note: 'Milk (B)' }, { now: T3 });
}
function variantC(): LedgerState {
  return deleteExpense(base(), 'e1', { now: T2 });
}

const rec = (s: LedgerState): LedgerRecords => sharedRecords(s);

describe('mergeLedgers', () => {
  const [a, b, c] = [rec(variantA()), rec(variantB()), rec(variantC())] as const;

  it('is commutative', () => {
    expect(mergeLedgers(a, b)).toEqual(mergeLedgers(b, a));
    expect(mergeLedgers(a, c)).toEqual(mergeLedgers(c, a));
  });

  it('is associative', () => {
    expect(mergeLedgers(mergeLedgers(a, b), c)).toEqual(mergeLedgers(a, mergeLedgers(b, c)));
    expect(mergeLedgers(mergeLedgers(c, a), b)).toEqual(mergeLedgers(c, mergeLedgers(b, a)));
  });

  it('is idempotent', () => {
    const m = mergeLedgers(a, b);
    expect(mergeLedgers(m, m)).toEqual(m);
    expect(mergeLedgers(m, a)).toEqual(m);
    expect(mergeLedgers(a, a)).toEqual(a);
  });

  it('keeps records that exist on only one side', () => {
    const m = mergeLedgers(a, b);
    expect(m.expenses.map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  it('newest edit wins', () => {
    const m = mergeLedgers(a, b);
    expect(m.expenses.find((e) => e.id === 'e1')?.note).toBe('Milk (B)');
  });

  it('a tombstone wins over an older edit', () => {
    const edited = rec(editExpense(base(), 'e1', { note: 'Old edit' }, { now: T2 }));
    const deleted = rec(deleteExpense(base(), 'e1', { now: T3 }));
    for (const m of [mergeLedgers(edited, deleted), mergeLedgers(deleted, edited)]) {
      expect(m.expenses[0]?.deletedAt).toBeDefined();
    }
  });

  it('a newer edit wins over an older tombstone (restore)', () => {
    const deleted = rec(deleteExpense(base(), 'e1', { now: T2 }));
    const edited = rec(editExpense(base(), 'e1', { note: 'Back' }, { now: T3 }));
    for (const m of [mergeLedgers(edited, deleted), mergeLedgers(deleted, edited)]) {
      expect(m.expenses[0]?.deletedAt).toBeUndefined();
      expect(m.expenses[0]?.note).toBe('Back');
    }
  });

  it('breaks exact updatedAt ties the same way in both orders', () => {
    const x = rec(editExpense(base(), 'e1', { note: 'X' }, { now: T2 }));
    const y = rec(editExpense(base(), 'e1', { note: 'Y' }, { now: T2 }));
    expect(mergeLedgers(x, y)).toEqual(mergeLedgers(y, x));
    const gone = rec(deleteExpense(base(), 'e1', { now: T2 }));
    expect(mergeLedgers(x, gone).expenses[0]?.deletedAt).toBeDefined();
    expect(mergeLedgers(gone, x).expenses[0]?.deletedAt).toBeDefined();
  });

  it('does not mutate its inputs', () => {
    const before = JSON.stringify([a, b]);
    mergeLedgers(a, b);
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

describe('mergeIntoState', () => {
  it('keeps local-only fields', () => {
    const local = base();
    const withIou: LedgerState = {
      ...local,
      households: local.households.map((h) => ({ ...h, myMemberId: 'm-local' })),
    };
    const out = mergeIntoState(withIou, rec(variantB()));
    expect(out.deviceMemberId).toBe(local.deviceMemberId);
    expect(out.households[0]?.myMemberId).toBe('m-local');
    expect(out.expenses).toHaveLength(2);
    expect(sharedRecords(out).households[0]).not.toHaveProperty('myMemberId');
  });
});
