import { describe, expect, it } from 'vitest';
import { addExpense, addMember, addSettlement, createHousehold } from './actions';
import { memberRemovalBlock, MemberRemovalError, removeMember, restoreMember } from './manage';
import { emptyState, type LedgerState } from './model';
import { activityFeed, netBalances } from './selectors';

const NOW = '2025-03-10T10:00:00.000Z';
const LATER = '2025-03-11T10:00:00.000Z';

function flat() {
  const created = createHousehold(emptyState(), { name: 'Flat 4B', myName: 'Me' }, { now: NOW, id: 'hh' });
  let state = addMember(created.state, { householdId: 'hh', name: 'Riya' }, { now: NOW, id: 'riya' }).state;
  state = addMember(state, { householdId: 'hh', name: 'Sam' }, { now: NOW, id: 'sam' }).state;
  return { state: { ...state, deviceMemberId: created.me!.id } as LedgerState, me: created.me!.id };
}

function spendEqual(state: LedgerState, paidBy: string, rupees: number) {
  return addExpense(
    state,
    {
      householdId: 'hh',
      date: '2025-03-10',
      note: 'Dinner',
      amountPaise: rupees * 100,
      paidBy,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'food',
    },
    { now: NOW, id: `e-${rupees}` },
  ).state;
}

describe('removeMember', () => {
  it('soft-removes someone who is settled up and keeps their history readable', () => {
    const { state } = flat();
    const next = removeMember(state, 'sam', { now: LATER });
    const sam = next.members.find((m) => m.id === 'sam')!;
    expect(sam).toMatchObject({ name: 'Sam', deletedAt: LATER, updatedAt: LATER });
    expect(next.members).toHaveLength(3);
  });

  it('blocks removal while the person owes or is owed, and says so', () => {
    const { state } = flat();
    const owed = spendEqual(state, 'sam', 300);
    const block = memberRemovalBlock(owed, 'sam');
    expect(block).toBeInstanceOf(MemberRemovalError);
    expect(block?.settleFirst).toBe(true);
    expect(block?.message).toBe('Sam is still owed ₹200. Settle first, then remove them.');
    expect(memberRemovalBlock(owed, 'riya')?.message).toBe('Riya still owes ₹100. Settle first, then remove them.');
    expect(() => removeMember(owed, 'sam')).toThrow(/Settle first/);
  });

  it('allows removal once the balance is settled', () => {
    const { state, me } = flat();
    let s = spendEqual(state, 'sam', 300);
    s = addSettlement(s, { householdId: 'hh', from: me, to: 'sam', paise: 10000, date: '2025-03-10', method: 'cash' }, { now: NOW, id: 'p1' }).state;
    s = addSettlement(s, { householdId: 'hh', from: 'riya', to: 'sam', paise: 10000, date: '2025-03-10', method: 'cash' }, { now: NOW, id: 'p2' }).state;
    expect(netBalances(s, 'hh').sam).toBe(0);
    expect(memberRemovalBlock(s, 'sam')).toBeNull();
    expect(removeMember(s, 'sam', { now: LATER }).members.find((m) => m.id === 'sam')?.deletedAt).toBe(LATER);
    expect(activityFeed(removeMember(s, 'sam'), 'hh')).toHaveLength(3);
  });

  it('will not remove this phone owner, the last person, or someone in a recurring bill', () => {
    const { state, me } = flat();
    expect(memberRemovalBlock(state, me)?.message).toMatch(/cannot remove yourself/i);
    expect(memberRemovalBlock(state, 'ghost')?.message).toMatch(/not in the household/i);
    const alone = { ...state, members: state.members.map((m) => (m.id === 'riya' ? m : { ...m, deletedAt: NOW })), deviceMemberId: me };
    expect(memberRemovalBlock(alone, 'riya')?.message).toMatch(/at least one person/i);
    const withBill: LedgerState = {
      ...state,
      recurring: [
        {
          id: 'r1', householdId: 'hh', name: 'Wifi', amountPaise: 100000, anchorDay: 5, nextDue: '2025-04-05', interval: 'monthly',
          paidBy: 'sam', split: { mode: 'equal', memberIds: [] }, categoryId: 'internet', createdAt: NOW, updatedAt: NOW,
        },
      ],
    };
    expect(memberRemovalBlock(withBill, 'sam')?.message).toMatch(/Wifi bill/);
  });
});

describe('restoreMember', () => {
  it('brings someone back with a newer updatedAt so it wins when merged', () => {
    const { state } = flat();
    const removed = removeMember(state, 'sam', { now: LATER });
    const back = restoreMember(removed, 'sam', { now: '2025-03-12T10:00:00.000Z' });
    const sam = back.members.find((m) => m.id === 'sam')!;
    expect(sam.deletedAt).toBeUndefined();
    expect(sam.updatedAt).toBe('2025-03-12T10:00:00.000Z');
  });

  it('refuses when someone with that name is already in', () => {
    const { state } = flat();
    const removed = removeMember(state, 'sam', { now: LATER });
    const replaced = addMember(removed, { householdId: 'hh', name: 'Sam' }, { now: LATER, id: 'sam2' }).state;
    expect(() => restoreMember(replaced, 'sam')).toThrow(/already in the household/);
  });
});
