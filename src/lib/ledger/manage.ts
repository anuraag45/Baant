import { addMonthsAnchored } from '../core/dates';
import { addExpense, assertDate, assertPaise, resolveSplit } from './actions';
import { formatMoney } from '../core/money';
import { recurringExpenseId } from './recurring';
import { netBalances } from './selectors';
import type { CategoryId, LedgerState, SplitSpec } from './model';

/** Edits for households, members and recurring bills. Pure, like actions.ts. */

function now(options: { now?: string }): string {
  return options.now ?? new Date().toISOString();
}

export function renameHousehold(
  state: LedgerState,
  householdId: string,
  name: string,
  options: { now?: string } = {},
): LedgerState {
  const clean = name.trim();
  if (!clean) {
    throw new Error('Household needs a name.');
  }
  return {
    ...state,
    households: state.households.map((h) =>
      h.id === householdId ? { ...h, name: clean, updatedAt: now(options) } : h,
    ),
  };
}

const UPI_PATTERN = /^[\w.-]{2,256}@[\w.-]{2,64}$/;

export function isValidUpi(value: string): boolean {
  return UPI_PATTERN.test(value.trim());
}

const PHONE_PATTERN = /^[6-9]\d{9}$/;

/** Updates contact details. Empty upiId or phone clears the field. */
export function updateMemberContact(
  state: LedgerState,
  memberId: string,
  contact: { upiId: string; phone: string },
  options: { now?: string } = {},
): LedgerState {
  const upiId = contact.upiId.trim();
  const phone = contact.phone.replace(/\s|-/g, '');
  if (upiId && !UPI_PATTERN.test(upiId)) {
    throw new Error('That UPI ID does not look right. It should be like name@bank.');
  }
  if (phone && !PHONE_PATTERN.test(phone)) {
    throw new Error('Use a 10-digit Indian mobile number.');
  }
  return {
    ...state,
    members: state.members.map((m) => {
      if (m.id !== memberId) {
        return m;
      }
      const { upiId: _u, phone: _p, ...rest } = m;
      void _u;
      void _p;
      return { ...rest, ...(upiId ? { upiId } : {}), ...(phone ? { phone } : {}), updatedAt: now(options) };
    }),
  };
}

export type RecurringPatch = {
  name?: string;
  amountPaise?: number;
  nextDue?: string;
  paidBy?: string;
  split?: SplitSpec;
  categoryId?: CategoryId;
};

export function updateRecurring(
  state: LedgerState,
  recurringId: string,
  patch: RecurringPatch,
  options: { now?: string } = {},
): LedgerState {
  const current = state.recurring.find((r) => r.id === recurringId);
  if (!current) {
    throw new Error('Bill not found.');
  }
  const amountPaise = patch.amountPaise ?? current.amountPaise;
  const split = patch.split ?? current.split;
  const nextDue = patch.nextDue ?? current.nextDue;
  const name = (patch.name ?? current.name).trim();
  if (!name) {
    throw new Error('Bill needs a name.');
  }
  assertPaise(amountPaise);
  assertDate(nextDue);
  resolveSplit(state, current.householdId, amountPaise, split);
  const anchorDay =
    patch.nextDue !== undefined && patch.nextDue !== current.nextDue
      ? Number(nextDue.slice(8, 10))
      : current.anchorDay;
  return {
    ...state,
    recurring: state.recurring.map((r) =>
      r.id === recurringId
        ? {
            ...r,
            name,
            amountPaise,
            split,
            nextDue,
            anchorDay,
            paidBy: patch.paidBy ?? r.paidBy,
            categoryId: patch.categoryId ?? r.categoryId,
            updatedAt: now(options),
          }
        : r,
    ),
  };
}

export function deleteRecurring(
  state: LedgerState,
  recurringId: string,
  options: { now?: string } = {},
): LedgerState {
  if (!state.recurring.some((r) => r.id === recurringId)) {
    throw new Error('Bill not found.');
  }
  const stamp = now(options);
  return {
    ...state,
    recurring: state.recurring.map((r) =>
      r.id === recurringId ? { ...r, deletedAt: stamp, updatedAt: stamp } : r,
    ),
  };
}

/** Records the next occurrence now (before its due date) and moves the bill forward. */
export function markRecurringPaid(
  state: LedgerState,
  recurringId: string,
  options: { now?: string } = {},
): LedgerState {
  const bill = state.recurring.find((r) => r.id === recurringId && !r.deletedAt);
  if (!bill) {
    throw new Error('Bill not found.');
  }
  const stamp = now(options);
  const id = recurringExpenseId(bill.id, bill.nextDue);
  let next = state;
  if (!state.expenses.some((e) => e.id === id)) {
    next = addExpense(
      state,
      {
        householdId: bill.householdId,
        date: bill.nextDue,
        note: bill.name,
        amountPaise: bill.amountPaise,
        paidBy: bill.paidBy,
        split: bill.split,
        categoryId: bill.categoryId,
        source: 'recurring',
        recurringId: bill.id,
      },
      { now: stamp, id },
    ).state;
  }
  const advanced = addMonthsAnchored(
    bill.nextDue,
    bill.interval === 'yearly' ? 12 : 1,
    bill.anchorDay,
  );
  return {
    ...next,
    recurring: next.recurring.map((r) =>
      r.id === bill.id ? { ...r, nextDue: advanced, updatedAt: stamp } : r,
    ),
  };
}

// ---------- removing people ----------

/** Raised when someone cannot be removed yet. `settleFirst` is true when money is still open. */
export class MemberRemovalError extends Error {
  constructor(
    message: string,
    readonly settleFirst: boolean,
  ) {
    super(message);
    this.name = 'MemberRemovalError';
  }
}

function recurringUsing(state: LedgerState, memberId: string) {
  return state.recurring.find(
    (r) =>
      !r.deletedAt &&
      (r.paidBy === memberId ||
        (r.split.mode === 'equal'
          ? r.split.memberIds.includes(memberId)
          : r.split.mode === 'shares'
            ? r.split.weights.some((w) => w.memberId === memberId)
            : r.split.paise.some((s) => s.memberId === memberId))),
  );
}

/** Why this person cannot be removed right now, or null when they can. */
export function memberRemovalBlock(state: LedgerState, memberId: string): MemberRemovalError | null {
  const member = state.members.find((m) => m.id === memberId && !m.deletedAt);
  if (!member) {
    return new MemberRemovalError('That person is not in the household.', false);
  }
  if (memberId === state.deviceMemberId) {
    return new MemberRemovalError('You cannot remove yourself here. Use Stop sharing on this phone instead.', false);
  }
  const live = state.members.filter((m) => m.householdId === member.householdId && !m.deletedAt);
  if (live.length <= 1) {
    return new MemberRemovalError('A household needs at least one person.', false);
  }
  const net = netBalances(state, member.householdId)[memberId] ?? 0;
  if (net !== 0) {
    return new MemberRemovalError(
      net > 0
        ? `${member.name} is still owed ${formatMoney(net)}. Settle first, then remove them.`
        : `${member.name} still owes ${formatMoney(-net)}. Settle first, then remove them.`,
      true,
    );
  }
  const bill = recurringUsing(state, memberId);
  if (bill) {
    return new MemberRemovalError(
      `${member.name} is part of the ${bill.name} bill. Change or delete that bill first.`,
      false,
    );
  }
  return null;
}

/**
 * Soft-removes a person. Their past expenses and payments stay readable, and their phone is signed
 * out the next time this household syncs. Only allowed when they are settled up.
 */
export function removeMember(state: LedgerState, memberId: string, options: { now?: string } = {}): LedgerState {
  const block = memberRemovalBlock(state, memberId);
  if (block) {
    throw block;
  }
  const stamp = now(options);
  return {
    ...state,
    members: state.members.map((m) => (m.id === memberId ? { ...m, deletedAt: stamp, updatedAt: stamp } : m)),
  };
}

/** Brings a removed person back. Their phone needs a new invite to sync again. */
export function restoreMember(state: LedgerState, memberId: string, options: { now?: string } = {}): LedgerState {
  const member = state.members.find((m) => m.id === memberId);
  if (!member) {
    throw new Error('That person is not in the household.');
  }
  const taken = state.members.some(
    (m) => m.householdId === member.householdId && !m.deletedAt && m.name.toLowerCase() === member.name.toLowerCase(),
  );
  if (taken) {
    throw new Error(`Someone named ${member.name} is already in the household.`);
  }
  const stamp = now(options);
  return {
    ...state,
    members: state.members.map((m) => {
      if (m.id !== memberId) {
        return m;
      }
      const { deletedAt: _gone, ...rest } = m;
      void _gone;
      return { ...rest, updatedAt: stamp };
    }),
  };
}
