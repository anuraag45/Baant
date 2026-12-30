import { describe, expect, it } from 'vitest';
import { addMember, createHousehold } from './actions';
import { emptyState, type LedgerState } from './model';
import { addRecurring, generateDueExpenses } from './recurring';
import { netBalances } from './selectors';

const NOW = '2025-03-10T10:00:00.000Z';

function setup(firstDue: string, extra: { interval?: 'monthly' | 'yearly'; amountPaise?: number } = {}) {
  const created = createHousehold(emptyState(), { name: 'Flat', myName: 'Me' }, { now: NOW, id: 'hh' });
  const riya = addMember(created.state, { householdId: 'hh', name: 'Riya' }, { id: 'riya', now: NOW });
  const me = created.me!.id;
  const r = addRecurring(
    riya.state,
    {
      householdId: 'hh',
      name: 'Rent',
      amountPaise: extra.amountPaise ?? 3_000_000,
      firstDue,
      paidBy: me,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'rent',
      ...(extra.interval ? { interval: extra.interval } : {}),
    },
    { id: 'rent', now: NOW },
  );
  return { state: r.state, me };
}

const dates = (state: LedgerState) => state.expenses.map((e) => e.date);

describe('addRecurring', () => {
  it('validates input', () => {
    const { state, me } = setup('2025-01-05');
    const base = {
      householdId: 'hh',
      name: 'Wifi',
      amountPaise: 100,
      firstDue: '2025-01-05',
      paidBy: me,
      split: { mode: 'equal' as const, memberIds: [] },
      categoryId: 'internet' as const,
    };
    expect(() => addRecurring(state, { ...base, name: ' ' })).toThrow(/name/);
    expect(() => addRecurring(state, { ...base, amountPaise: 0 })).toThrow();
    expect(() => addRecurring(state, { ...base, anchorDay: 32 })).toThrow(/day/);
    expect(() => addRecurring(state, { ...base, paidBy: 'ghost' })).toThrow();
    expect(() => addRecurring(state, { ...base, firstDue: 'x' })).toThrow(/date/);
    expect(() =>
      addRecurring(state, { ...base, split: { mode: 'equal', memberIds: ['ghost'] } }),
    ).toThrow();
  });
});

describe('generateDueExpenses', () => {
  it('does nothing before the due date', () => {
    const { state } = setup('2025-04-01');
    const out = generateDueExpenses(state, '2025-03-31', { now: NOW });
    expect(out.created).toEqual([]);
    expect(out.state).toEqual(state);
  });

  it('creates the expense on the due date and advances nextDue', () => {
    const { state } = setup('2025-03-05');
    const out = generateDueExpenses(state, '2025-03-05', { now: NOW });
    expect(dates(out.state)).toEqual(['2025-03-05']);
    expect(out.state.expenses[0]).toMatchObject({
      id: 'rent@2025-03-05',
      source: 'recurring',
      recurringId: 'rent',
      amountPaise: 3_000_000,
    });
    expect(out.state.recurring[0]?.nextDue).toBe('2025-04-05');
  });

  it('catches up every missed month', () => {
    const { state } = setup('2025-01-05');
    const out = generateDueExpenses(state, '2025-04-20', { now: NOW });
    expect(dates(out.state)).toEqual(['2025-01-05', '2025-02-05', '2025-03-05', '2025-04-05']);
    expect(out.state.recurring[0]?.nextDue).toBe('2025-05-05');
  });

  it('is idempotent', () => {
    const { state } = setup('2025-01-05');
    const once = generateDueExpenses(state, '2025-04-20', { now: NOW });
    const twice = generateDueExpenses(once.state, '2025-04-20', { now: NOW });
    expect(twice.created).toEqual([]);
    expect(twice.state).toEqual(once.state);
  });

  it('does not duplicate when nextDue was rolled back but the expense exists', () => {
    const { state } = setup('2025-01-05');
    const once = generateDueExpenses(state, '2025-02-10', { now: NOW });
    const rolledBack: LedgerState = {
      ...once.state,
      recurring: once.state.recurring.map((r) => ({ ...r, nextDue: '2025-01-05' })),
    };
    const again = generateDueExpenses(rolledBack, '2025-02-10', { now: NOW });
    expect(again.state.expenses).toHaveLength(2);
    expect(again.state.recurring[0]?.nextDue).toBe('2025-03-05');
  });

  it('clamps the 31st to Feb 28 and returns to the 31st', () => {
    const { state } = setup('2025-01-31');
    const out = generateDueExpenses(state, '2025-03-31', { now: NOW });
    expect(dates(out.state)).toEqual(['2025-01-31', '2025-02-28', '2025-03-31']);
    expect(out.state.recurring[0]?.nextDue).toBe('2025-04-30');
  });

  it('clamps to Feb 29 in a leap year', () => {
    const { state } = setup('2024-01-31');
    const out = generateDueExpenses(state, '2024-02-29', { now: NOW });
    expect(dates(out.state)).toEqual(['2024-01-31', '2024-02-29']);
  });

  it('supports yearly bills', () => {
    const { state } = setup('2023-06-10', { interval: 'yearly' });
    const out = generateDueExpenses(state, '2025-06-10', { now: NOW });
    expect(dates(out.state)).toEqual(['2023-06-10', '2024-06-10', '2025-06-10']);
  });

  it('skips deleted recurring bills', () => {
    const { state } = setup('2025-01-05');
    const deleted: LedgerState = {
      ...state,
      recurring: state.recurring.map((r) => ({ ...r, deletedAt: NOW })),
    };
    expect(generateDueExpenses(deleted, '2025-04-20', { now: NOW }).created).toEqual([]);
  });

  it('generated shares sum to the amount and balances sum to zero', () => {
    const { state } = setup('2025-01-05', { amountPaise: 1_000_003 });
    const out = generateDueExpenses(state, '2025-03-20', { now: NOW });
    for (const e of out.state.expenses) {
      expect(e.shares.reduce((s, x) => s + x.paise, 0)).toBe(1_000_003);
    }
    const total = Object.values(netBalances(out.state, 'hh')).reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });
});
