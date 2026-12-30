import { describe, expect, it } from 'vitest';
import { simplifyTransfers } from '../core/splits';
import {
  addExpense,
  addMember,
  addSettlement,
  createHousehold,
  deleteExpense,
  deleteSettlement,
  editExpense,
  purgeDeleted,
  quickIou,
  renameMember,
  restoreExpense,
  restoreSettlement,
} from './actions';
import { emptyState, type LedgerState } from './model';
import {
  activityFeed,
  dueSoon,
  monthSummary,
  myBalanceSummary,
  netBalances,
  pairLedger,
  perPersonBalance,
  personSummary,
  recentlyDeleted,
  suggestedTransfers,
} from './selectors';

const NOW = '2025-03-10T10:00:00.000Z';

type Flat = { state: LedgerState; hh: string; me: string; riya: string; sam: string };

function flat(): Flat {
  const created = createHousehold(emptyState(), { name: 'Flat 4B', myName: 'Me' }, { now: NOW, id: 'hh' });
  const withRiya = addMember(created.state, { householdId: 'hh', name: 'Riya' }, { now: NOW, id: 'riya' });
  const withSam = addMember(withRiya.state, { householdId: 'hh', name: 'Sam' }, { now: NOW, id: 'sam' });
  return { state: withSam.state, hh: 'hh', me: created.me!.id, riya: 'riya', sam: 'sam' };
}

describe('households and members', () => {
  it('sets the device member to the creator', () => {
    const f = flat();
    expect(f.state.deviceMemberId).toBe(f.me);
    expect(f.state.members).toHaveLength(3);
  });

  it('rejects duplicate and blank names, and renames', () => {
    const f = flat();
    expect(() => addMember(f.state, { householdId: f.hh, name: ' riya ' })).toThrow(/already/);
    expect(() => addMember(f.state, { householdId: f.hh, name: '  ' })).toThrow(/name/);
    const renamed = renameMember(f.state, f.riya, 'Riya S', { now: '2025-03-11T00:00:00.000Z' });
    expect(renamed.members.find((m) => m.id === f.riya)?.name).toBe('Riya S');
    expect(() => renameMember(f.state, f.riya, 'Sam')).toThrow(/already/);
  });
});

describe('expenses', () => {
  it('splits equally with remainders and shares always sum to the amount', () => {
    const f = flat();
    for (const amount of [1, 2, 100, 10_001, 99_999]) {
      const { expense } = addExpense(f.state, {
        householdId: f.hh,
        date: '2025-03-01',
        note: 'x',
        amountPaise: amount,
        paidBy: f.me,
        split: { mode: 'equal', memberIds: [] },
        categoryId: 'food',
      });
      expect(expense.shares.reduce((s, x) => s + x.paise, 0)).toBe(amount);
      expect(expense.shares).toHaveLength(3);
    }
  });

  it('supports weighted and exact splits and rejects bad ones', () => {
    const f = flat();
    const base = {
      householdId: f.hh,
      date: '2025-03-01',
      note: 'Rent',
      amountPaise: 30_000,
      paidBy: f.me,
      categoryId: 'rent' as const,
    };
    const weighted = addExpense(f.state, {
      ...base,
      split: {
        mode: 'shares',
        weights: [
          { memberId: f.me, weight: 2 },
          { memberId: f.riya, weight: 1 },
        ],
      },
    });
    expect(weighted.expense.shares.map((s) => s.paise)).toEqual([20_000, 10_000]);

    const exact = addExpense(f.state, {
      ...base,
      split: {
        mode: 'exact',
        paise: [
          { memberId: f.me, paise: 10_000 },
          { memberId: f.sam, paise: 20_000 },
        ],
      },
    });
    expect(exact.expense.shares).toHaveLength(2);

    expect(() =>
      addExpense(f.state, {
        ...base,
        split: { mode: 'exact', paise: [{ memberId: f.me, paise: 29_999 }] },
      }),
    ).toThrow(/add up/);
    expect(() =>
      addExpense(f.state, { ...base, split: { mode: 'equal', memberIds: ['ghost'] } }),
    ).toThrow(/household/);
    expect(() =>
      addExpense(f.state, { ...base, amountPaise: 0, split: { mode: 'equal', memberIds: [] } }),
    ).toThrow(/more than zero/);
    expect(() =>
      addExpense(f.state, { ...base, amountPaise: 10.5, split: { mode: 'equal', memberIds: [] } }),
    ).toThrow();
    expect(() =>
      addExpense(f.state, { ...base, date: '1/2/25', split: { mode: 'equal', memberIds: [] } }),
    ).toThrow(/date/);
    expect(() =>
      addExpense(f.state, { ...base, paidBy: 'ghost', split: { mode: 'equal', memberIds: [] } }),
    ).toThrow(/not in this household/);
  });

  it('edits an expense and keeps proportions when only the amount changes', () => {
    const f = flat();
    const { state, expense } = addExpense(
      f.state,
      {
        householdId: f.hh,
        date: '2025-03-01',
        note: 'Rent',
        amountPaise: 30_000,
        paidBy: f.me,
        split: {
          mode: 'shares',
          weights: [
            { memberId: f.me, weight: 1 },
            { memberId: f.riya, weight: 2 },
          ],
        },
        categoryId: 'rent',
      },
      { id: 'e1' },
    );
    expect(expense.shares.map((s) => s.paise)).toEqual([10_000, 20_000]);
    const edited = editExpense(state, 'e1', { amountPaise: 60_000, note: ' Rent March ' });
    const e = edited.expenses[0]!;
    expect(e.shares.map((s) => s.paise)).toEqual([20_000, 40_000]);
    expect(e.note).toBe('Rent March');
    expect(() => editExpense(state, 'nope', {})).toThrow(/not found/);
  });

  it('deletes and restores an expense, changing balances accordingly', () => {
    const f = flat();
    const { state } = addExpense(
      f.state,
      {
        householdId: f.hh,
        date: '2025-03-01',
        note: 'Dinner',
        amountPaise: 9_000,
        paidBy: f.me,
        split: { mode: 'equal', memberIds: [] },
        categoryId: 'food',
      },
      { id: 'e1' },
    );
    const deleted = deleteExpense(state, 'e1', { now: '2025-03-11T00:00:00.000Z' });
    expect(deleted.expenses[0]?.deletedAt).toBe('2025-03-11T00:00:00.000Z');
    expect(Object.values(netBalances(deleted, f.hh)).every((v) => v === 0)).toBe(true);
    expect(activityFeed(deleted, f.hh)).toHaveLength(0);
    expect(recentlyDeleted(deleted, f.hh, '2025-03-12T00:00:00.000Z')).toEqual([
      { type: 'expense', id: 'e1', deletedAt: '2025-03-11T00:00:00.000Z' },
    ]);

    const restored = restoreExpense(deleted, 'e1', { now: '2025-03-12T00:00:00.000Z' });
    expect(restored.expenses[0]?.deletedAt).toBeUndefined();
    expect(netBalances(restored, f.hh)[f.me]).toBe(6_000);
  });

  it('purges items deleted more than 30 days ago only', () => {
    const f = flat();
    const { state } = addExpense(
      f.state,
      {
        householdId: f.hh,
        date: '2025-03-01',
        note: 'a',
        amountPaise: 100,
        paidBy: f.me,
        split: { mode: 'equal', memberIds: [] },
        categoryId: 'other',
      },
      { id: 'e1' },
    );
    const deleted = deleteExpense(state, 'e1', { now: '2025-03-11T00:00:00.000Z' });
    expect(purgeDeleted(deleted, '2025-04-05T00:00:00.000Z').expenses).toHaveLength(1);
    expect(purgeDeleted(deleted, '2025-04-11T00:00:01.000Z').expenses).toHaveLength(0);
    expect(recentlyDeleted(deleted, f.hh, '2025-04-11T00:00:01.000Z')).toHaveLength(0);
  });
});

describe('balances and settle-up', () => {
  function withExpenses(): Flat {
    const f = flat();
    let state = f.state;
    const spend = (id: string, amount: number, paidBy: string, ids: string[]) => {
      state = addExpense(
        state,
        {
          householdId: f.hh,
          date: '2025-03-02',
          note: id,
          amountPaise: amount,
          paidBy,
          split: { mode: 'equal', memberIds: ids },
          categoryId: 'groceries',
        },
        { id },
      ).state;
    };
    spend('a', 10_001, f.me, []);
    spend('b', 7_777, f.riya, []);
    spend('c', 333, f.sam, [f.me, f.sam]);
    spend('d', 1, f.me, [f.riya]);
    return { ...f, state };
  }

  it('net balances always sum to zero', () => {
    const f = withExpenses();
    const nets = Object.values(netBalances(f.state, f.hh));
    expect(nets.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('applying suggested transfers as settlements zeroes every balance', () => {
    const f = withExpenses();
    let state = f.state;
    const transfers = simplifyTransfers(netBalances(state, f.hh));
    expect(transfers.length).toBeGreaterThan(0);
    expect(suggestedTransfers(state, f.hh)).toEqual(transfers);
    for (const t of transfers) {
      state = addSettlement(state, {
        householdId: f.hh,
        from: t.from,
        to: t.to,
        paise: t.paise,
        date: '2025-03-09',
        method: 'upi',
      }).state;
    }
    expect(Object.values(netBalances(state, f.hh)).every((v) => v === 0)).toBe(true);
    expect(myBalanceSummary(state, f.hh, f.me).status).toBe('settled');
    expect(activityFeed(state, f.hh)[0]?.type).toBe('settlement');
  });

  it('per-person balances add up to my net, and the summary names the direction', () => {
    const f = withExpenses();
    const people = perPersonBalance(f.state, f.hh, f.me);
    const summary = myBalanceSummary(f.state, f.hh, f.me);
    const net = netBalances(f.state, f.hh)[f.me]!;
    expect(people.reduce((s, p) => s + p.paise, 0)).toBe(net);
    expect(summary.netPaise).toBe(net);
    expect(summary.getPaise - summary.owePaise).toBe(net);
    expect(summary.status).toBe(net > 0 ? 'get' : net < 0 ? 'owe' : 'settled');
  });

  it('settling a direct debt moves the per-person balance', () => {
    const f = flat();
    const { state } = addExpense(f.state, {
      householdId: f.hh,
      date: '2025-03-02',
      note: 'Cab',
      amountPaise: 600,
      paidBy: f.me,
      split: { mode: 'equal', memberIds: [f.me, f.riya] },
      categoryId: 'travel',
    });
    expect(perPersonBalance(state, f.hh, f.me).find((p) => p.memberId === f.riya)?.paise).toBe(300);
    const paid = addSettlement(state, {
      householdId: f.hh,
      from: f.riya,
      to: f.me,
      paise: 300,
      date: '2025-03-03',
    });
    expect(perPersonBalance(paid.state, f.hh, f.me).find((p) => p.memberId === f.riya)?.paise).toBe(0);
    const gone = deleteSettlement(paid.state, paid.settlement.id);
    expect(perPersonBalance(gone, f.hh, f.me).find((p) => p.memberId === f.riya)?.paise).toBe(300);
    const back = restoreSettlement(gone, paid.settlement.id);
    expect(back.settlements[0]?.deletedAt).toBeUndefined();
  });

  it('validates settlements', () => {
    const f = flat();
    const base = { householdId: f.hh, from: f.me, to: f.riya, paise: 100, date: '2025-03-03' };
    expect(() => addSettlement(f.state, { ...base, to: f.me })).toThrow(/different/);
    expect(() => addSettlement(f.state, { ...base, paise: 0 })).toThrow();
    expect(() => addSettlement(f.state, { ...base, from: 'ghost' })).toThrow();
  });
});

describe('quickIou', () => {
  it('creates a private two-person household and reuses it', () => {
    const first = quickIou(emptyState(), {
      myName: 'Me',
      friendName: 'Karan',
      amountPaise: 50_000,
      direction: 'lent',
      date: '2025-03-04',
    });
    const h = first.household;
    expect(h.kind).toBe('iou');
    expect(first.state.members.filter((m) => m.householdId === h.id)).toHaveLength(2);
    const nets = netBalances(first.state, h.id);
    expect(nets[h.myMemberId!]).toBe(50_000);

    const second = quickIou(first.state, {
      myName: 'Me',
      friendName: 'karan',
      amountPaise: 20_000,
      direction: 'borrowed',
      date: '2025-03-05',
    });
    expect(second.state.households).toHaveLength(1);
    expect(netBalances(second.state, h.id)[h.myMemberId!]).toBe(30_000);
    expect(myBalanceSummary(second.state, h.id, h.myMemberId!)).toMatchObject({
      status: 'get',
      getPaise: 30_000,
    });
  });
});

describe('monthSummary and dueSoon', () => {
  it('totals by category with month-over-month change', () => {
    const f = flat();
    let state = f.state;
    const add = (date: string, amount: number, categoryId: 'rent' | 'groceries') => {
      state = addExpense(state, {
        householdId: f.hh,
        date,
        note: 'n',
        amountPaise: amount,
        paidBy: f.me,
        split: { mode: 'equal', memberIds: [] },
        categoryId,
      }).state;
    };
    add('2025-02-03', 100_000, 'rent');
    add('2025-02-10', 10_000, 'groceries');
    add('2025-03-03', 100_000, 'rent');
    add('2025-03-10', 11_800, 'groceries');
    const m = monthSummary(state, f.hh, '2025-03');
    expect(m.totalPaise).toBe(111_800);
    expect(m.previousTotalPaise).toBe(110_000);
    expect(m.changePct).toBe(2);
    expect(m.byCategory.map((c) => c.categoryId)).toEqual(['rent', 'groceries']);
    expect(m.byCategory[1]?.changePct).toBe(18);
    expect(monthSummary(state, f.hh, '2025-01').changePct).toBeNull();
    expect(monthSummary(state, f.hh, '2025-01').totalPaise).toBe(0);
    // January lookup crosses a year boundary correctly.
    expect(monthSummary(state, f.hh, '2025-01').previousTotalPaise).toBe(0);
  });

  it('lists recurring bills due soon, soonest and overdue first', () => {
    const f = flat();
    const mk = (id: string, nextDue: string) => ({
      id,
      householdId: f.hh,
      name: id,
      amountPaise: 100,
      anchorDay: 1,
      nextDue,
      interval: 'monthly' as const,
      paidBy: f.me,
      split: { mode: 'equal' as const, memberIds: [] },
      categoryId: 'utilities' as const,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const state: LedgerState = {
      ...f.state,
      recurring: [mk('later', '2025-03-30'), mk('soon', '2025-03-12'), mk('overdue', '2025-03-08')],
    };
    const due = dueSoon(state, f.hh, '2025-03-10');
    expect(due.map((d) => d.recurring.id)).toEqual(['overdue', 'soon']);
    expect(due.map((d) => d.daysUntil)).toEqual([-2, 2]);
  });
});

describe('suggestedTransfers uses the minimal plan', () => {
  it('needs 3 payments where listed-order greedy needs 4', () => {
    let state = createHousehold(emptyState(), { name: 'Trip', myName: 'a' }, { now: NOW, id: 'hh' }).state;
    const ids: Record<string, string> = { a: state.deviceMemberId! };
    for (const n of ['b', 'c', 'd', 'e', 'f']) {
      const r = addMember(state, { householdId: 'hh', name: n }, { now: NOW, id: n });
      state = r.state;
      ids[n] = n;
    }
    const pay = (by: string, to: string, paise: number) => {
      state = addExpense(
        state,
        {
          householdId: 'hh',
          date: '2025-03-09',
          note: 'x',
          amountPaise: paise,
          paidBy: ids[by]!,
          split: { mode: 'exact', paise: [{ memberId: ids[to]!, paise }] },
          categoryId: 'other',
        },
        { now: NOW },
      ).state;
    };
    pay('e', 'a', 500);
    pay('d', 'b', 300);
    pay('f', 'c', 200);
    const nets = netBalances(state, 'hh');
    expect(simplifyTransfers(nets)).toHaveLength(4);
    expect(suggestedTransfers(state, 'hh')).toHaveLength(3);
  });
});

describe('person summary and pair ledger', () => {
  function seeded() {
    const f = flat();
    let state = f.state;
    const spend = (paidBy: string, amountPaise: number, categoryId: 'food' | 'rent', date: string, note: string) => {
      state = addExpense(
        state,
        { householdId: f.hh, date, note, amountPaise, paidBy, split: { mode: 'equal', memberIds: [] }, categoryId },
        { now: NOW },
      ).state;
    };
    spend(f.me, 30000, 'food', '2025-03-01', 'Dinner');
    spend(f.riya, 9000, 'rent', '2025-03-02', 'Rent bit');
    state = addSettlement(state, { householdId: f.hh, from: f.riya, to: f.me, paise: 5000, date: '2025-03-03', method: 'upi' }, { now: NOW }).state;
    return { f, state };
  }

  it('totals what a person paid, their share and category mix', () => {
    const { f, state } = seeded();
    const s = personSummary(state, f.hh, f.riya);
    expect(s.paidPaise).toBe(9000);
    expect(s.sharePaise).toBe(13000);
    expect(s.byCategory).toEqual([
      { categoryId: 'food', paise: 10000, pct: 77 },
      { categoryId: 'rent', paise: 3000, pct: 23 },
    ]);
    expect(s.netPaise).toBe(netBalances(state, f.hh)[f.riya]);
  });

  it('keeps a running balance that ends at the direct balance', () => {
    const { f, state } = seeded();
    const rows = pairLedger(state, f.hh, f.me, f.riya);
    expect(rows.map((r) => r.runningPaise)).toEqual([10000, 7000, 2000]);
    const direct = perPersonBalance(state, f.hh, f.me).find((p) => p.memberId === f.riya)!.paise;
    expect(rows.at(-1)!.runningPaise).toBe(direct);
  });
});
