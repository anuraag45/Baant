import { splitByShares, splitEvenly } from '../core/splits';
import {
  DELETED_RETENTION_DAYS,
  type CategoryId,
  type Expense,
  type ExpenseSource,
  type Household,
  type LedgerState,
  type Member,
  type Settlement,
  type SettlementMethod,
  type Share,
  type SplitSpec,
} from './model';

/** Pure state transitions. Each returns a new state and never mutates its input. */

export type ActionOptions = {
  /** Current time as an ISO string. Defaults to the real clock. */
  now?: string;
  /** Id for the entity being created. Defaults to a random UUID. */
  id?: string;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function stamp(options: ActionOptions): string {
  return options.now ?? new Date().toISOString();
}

function newId(options: ActionOptions): string {
  return options.id ?? crypto.randomUUID();
}

function cleanName(name: string, label: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error(`${label} needs a name.`);
  }
  return trimmed;
}

export function assertDate(date: string): void {
  if (!DATE_PATTERN.test(date)) {
    throw new Error('Use a valid date.');
  }
}

export function assertPaise(paise: number, label = 'Amount'): void {
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new Error(`${label} must be more than zero.`);
  }
}

function householdMemberIds(state: LedgerState, householdId: string): string[] {
  return state.members.filter((m) => m.householdId === householdId && !m.deletedAt).map((m) => m.id);
}

/** Turns a split spec into per-member paise that always sum to the amount. */
export function resolveSplit(
  state: LedgerState,
  householdId: string,
  amountPaise: number,
  split: SplitSpec,
): Share[] {
  const allowed = new Set(householdMemberIds(state, householdId));
  const requireMember = (memberId: string) => {
    if (!allowed.has(memberId)) {
      throw new Error('Everyone in a split must be in the household.');
    }
  };

  if (split.mode === 'equal') {
    const ids = split.memberIds.length > 0 ? split.memberIds : [...allowed];
    ids.forEach(requireMember);
    if (new Set(ids).size !== ids.length) {
      throw new Error('Each person can only appear once in a split.');
    }
    return splitEvenly(amountPaise, ids).map((s) => ({ memberId: s.personId, paise: s.paise }));
  }

  if (split.mode === 'shares') {
    split.weights.forEach((w) => requireMember(w.memberId));
    if (new Set(split.weights.map((w) => w.memberId)).size !== split.weights.length) {
      throw new Error('Each person can only appear once in a split.');
    }
    return splitByShares(
      amountPaise,
      split.weights.map((w) => ({ personId: w.memberId, weight: w.weight })),
    ).map((s) => ({ memberId: s.personId, paise: s.paise }));
  }

  split.paise.forEach((s) => {
    requireMember(s.memberId);
    if (!Number.isSafeInteger(s.paise) || s.paise < 0) {
      throw new Error('Shares must be whole paise.');
    }
  });
  if (new Set(split.paise.map((s) => s.memberId)).size !== split.paise.length) {
    throw new Error('Each person can only appear once in a split.');
  }
  const total = split.paise.reduce((sum, s) => sum + s.paise, 0);
  if (total !== amountPaise) {
    throw new Error('Shares must add up to the amount.');
  }
  return split.paise.map((s) => ({ ...s }));
}

function requireHousehold(state: LedgerState, householdId: string): Household {
  const household = state.households.find((h) => h.id === householdId);
  if (!household) {
    throw new Error('Household not found.');
  }
  return household;
}

function requireMemberIn(state: LedgerState, householdId: string, memberId: string): void {
  if (!state.members.some((m) => m.id === memberId && m.householdId === householdId)) {
    throw new Error('That person is not in this household.');
  }
}

export function createHousehold(
  state: LedgerState,
  input: { name: string; myName?: string },
  options: ActionOptions = {},
): { state: LedgerState; household: Household; me?: Member } {
  const now = stamp(options);
  const household: Household = {
    id: newId(options),
    name: cleanName(input.name, 'Household'),
    currency: 'INR',
    createdAt: now,
    updatedAt: now,
  };
  let next: LedgerState = { ...state, households: [...state.households, household] };
  if (input.myName === undefined) {
    return { state: next, household };
  }
  const added = addMember(next, { householdId: household.id, name: input.myName }, { now });
  next = added.state;
  if (state.deviceMemberId === null) {
    next = { ...next, deviceMemberId: added.member.id };
  }
  return { state: next, household, me: added.member };
}

export function addMember(
  state: LedgerState,
  input: { householdId: string; name: string; upiId?: string; phone?: string },
  options: ActionOptions = {},
): { state: LedgerState; member: Member } {
  requireHousehold(state, input.householdId);
  const now = stamp(options);
  const name = cleanName(input.name, 'Member');
  const duplicate = state.members.some(
    (m) => m.householdId === input.householdId && !m.deletedAt && m.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) {
    throw new Error(`${name} is already in this household.`);
  }
  const member: Member = {
    id: newId(options),
    householdId: input.householdId,
    name,
    ...(input.upiId ? { upiId: input.upiId.trim() } : {}),
    ...(input.phone ? { phone: input.phone.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return { state: { ...state, members: [...state.members, member] }, member };
}

export function renameMember(
  state: LedgerState,
  memberId: string,
  name: string,
  options: ActionOptions = {},
): LedgerState {
  const target = state.members.find((m) => m.id === memberId);
  if (!target) {
    throw new Error('Member not found.');
  }
  const clean = cleanName(name, 'Member');
  const duplicate = state.members.some(
    (m) =>
      m.id !== memberId &&
      m.householdId === target.householdId &&
      m.name.toLowerCase() === clean.toLowerCase(),
  );
  if (duplicate) {
    throw new Error(`${clean} is already in this household.`);
  }
  const now = stamp(options);
  return {
    ...state,
    members: state.members.map((m) => (m.id === memberId ? { ...m, name: clean, updatedAt: now } : m)),
  };
}

export type ExpenseInput = {
  householdId: string;
  date: string;
  note: string;
  amountPaise: number;
  paidBy: string;
  split: SplitSpec;
  categoryId: CategoryId;
  source?: ExpenseSource;
  recurringId?: string;
  importKey?: string;
};

export function addExpense(
  state: LedgerState,
  input: ExpenseInput,
  options: ActionOptions = {},
): { state: LedgerState; expense: Expense } {
  requireHousehold(state, input.householdId);
  assertDate(input.date);
  assertPaise(input.amountPaise);
  requireMemberIn(state, input.householdId, input.paidBy);
  const shares = resolveSplit(state, input.householdId, input.amountPaise, input.split);
  const now = stamp(options);
  const expense: Expense = {
    id: newId(options),
    householdId: input.householdId,
    date: input.date,
    note: input.note.trim(),
    amountPaise: input.amountPaise,
    paidBy: input.paidBy,
    shares,
    categoryId: input.categoryId,
    source: input.source ?? 'manual',
    ...(input.recurringId ? { recurringId: input.recurringId } : {}),
    ...(input.importKey ? { importKey: input.importKey } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return { state: { ...state, expenses: [...state.expenses, expense] }, expense };
}

export type ExpensePatch = Partial<
  Pick<ExpenseInput, 'date' | 'note' | 'amountPaise' | 'paidBy' | 'categoryId' | 'split'>
>;

export function editExpense(
  state: LedgerState,
  expenseId: string,
  patch: ExpensePatch,
  options: ActionOptions = {},
): LedgerState {
  const current = state.expenses.find((e) => e.id === expenseId);
  if (!current) {
    throw new Error('Expense not found.');
  }
  const date = patch.date ?? current.date;
  const amountPaise = patch.amountPaise ?? current.amountPaise;
  const paidBy = patch.paidBy ?? current.paidBy;
  assertDate(date);
  assertPaise(amountPaise);
  requireMemberIn(state, current.householdId, paidBy);

  let shares = current.shares;
  if (patch.split) {
    shares = resolveSplit(state, current.householdId, amountPaise, patch.split);
  } else if (patch.amountPaise !== undefined && patch.amountPaise !== current.amountPaise) {
    // Keep the existing proportions when only the amount changes.
    const people = current.shares.filter((s) => s.paise > 0);
    const split: SplitSpec =
      people.length > 0
        ? { mode: 'shares', weights: people.map((s) => ({ memberId: s.memberId, weight: s.paise })) }
        : { mode: 'equal', memberIds: current.shares.map((s) => s.memberId) };
    shares = resolveSplit(state, current.householdId, amountPaise, split);
  }

  const updated: Expense = {
    ...current,
    date,
    amountPaise,
    paidBy,
    shares,
    note: patch.note === undefined ? current.note : patch.note.trim(),
    categoryId: patch.categoryId ?? current.categoryId,
    updatedAt: stamp(options),
  };
  return { ...state, expenses: state.expenses.map((e) => (e.id === expenseId ? updated : e)) };
}

function withDeletedAt<T extends { deletedAt?: string; updatedAt: string }>(
  item: T,
  deletedAt: string | undefined,
  now: string,
): T {
  const { deletedAt: _old, ...rest } = item;
  void _old;
  return { ...(rest as T), ...(deletedAt ? { deletedAt } : {}), updatedAt: now };
}

export function deleteExpense(
  state: LedgerState,
  expenseId: string,
  options: ActionOptions = {},
): LedgerState {
  if (!state.expenses.some((e) => e.id === expenseId)) {
    throw new Error('Expense not found.');
  }
  const now = stamp(options);
  return {
    ...state,
    expenses: state.expenses.map((e) => (e.id === expenseId ? withDeletedAt(e, now, now) : e)),
  };
}

export function restoreExpense(
  state: LedgerState,
  expenseId: string,
  options: ActionOptions = {},
): LedgerState {
  if (!state.expenses.some((e) => e.id === expenseId)) {
    throw new Error('Expense not found.');
  }
  const now = stamp(options);
  return {
    ...state,
    expenses: state.expenses.map((e) => (e.id === expenseId ? withDeletedAt(e, undefined, now) : e)),
  };
}

export type SettlementInput = {
  householdId: string;
  from: string;
  to: string;
  paise: number;
  date: string;
  method?: SettlementMethod;
};

export function addSettlement(
  state: LedgerState,
  input: SettlementInput,
  options: ActionOptions = {},
): { state: LedgerState; settlement: Settlement } {
  requireHousehold(state, input.householdId);
  assertDate(input.date);
  assertPaise(input.paise);
  if (input.from === input.to) {
    throw new Error('Pick two different people.');
  }
  requireMemberIn(state, input.householdId, input.from);
  requireMemberIn(state, input.householdId, input.to);
  const now = stamp(options);
  const settlement: Settlement = {
    id: newId(options),
    householdId: input.householdId,
    from: input.from,
    to: input.to,
    paise: input.paise,
    date: input.date,
    method: input.method ?? 'other',
    createdAt: now,
    updatedAt: now,
  };
  return { state: { ...state, settlements: [...state.settlements, settlement] }, settlement };
}

export function deleteSettlement(
  state: LedgerState,
  settlementId: string,
  options: ActionOptions = {},
): LedgerState {
  if (!state.settlements.some((s) => s.id === settlementId)) {
    throw new Error('Payment not found.');
  }
  const now = stamp(options);
  return {
    ...state,
    settlements: state.settlements.map((s) =>
      s.id === settlementId ? withDeletedAt(s, now, now) : s,
    ),
  };
}

export function restoreSettlement(
  state: LedgerState,
  settlementId: string,
  options: ActionOptions = {},
): LedgerState {
  if (!state.settlements.some((s) => s.id === settlementId)) {
    throw new Error('Payment not found.');
  }
  const now = stamp(options);
  return {
    ...state,
    settlements: state.settlements.map((s) =>
      s.id === settlementId ? withDeletedAt(s, undefined, now) : s,
    ),
  };
}

export type QuickIouInput = {
  myName: string;
  friendName: string;
  amountPaise: number;
  /** 'lent' = I paid and the friend owes me. 'borrowed' = the friend paid and I owe them. */
  direction: 'lent' | 'borrowed';
  date: string;
  note?: string;
};

/** Records a friend IOU in a private two-person household, creating it on first use. */
export function quickIou(
  state: LedgerState,
  input: QuickIouInput,
  options: ActionOptions = {},
): { state: LedgerState; expense: Expense; household: Household } {
  const friendName = cleanName(input.friendName, 'Friend');
  const myName = cleanName(input.myName, 'You');
  assertPaise(input.amountPaise);
  const now = stamp(options);

  let next = state;
  let household = state.households.find(
    (h) =>
      h.kind === 'iou' &&
      state.members.some(
        (m) => m.householdId === h.id && m.name.toLowerCase() === friendName.toLowerCase(),
      ),
  );
  if (!household) {
    const created = createHousehold(next, { name: friendName }, { now });
    next = created.state;
    household = created.household;
    const me = addMember(next, { householdId: household.id, name: myName }, { now });
    next = me.state;
    const friend = addMember(next, { householdId: household.id, name: friendName }, { now });
    next = friend.state;
    household = { ...household, kind: 'iou', myMemberId: me.member.id };
    const finalHousehold = household;
    next = {
      ...next,
      households: next.households.map((h) => (h.id === finalHousehold.id ? finalHousehold : h)),
    };
  }

  const householdId = household.id;
  const meId = household.myMemberId;
  const friendId = next.members.find(
    (m) => m.householdId === householdId && m.name.toLowerCase() === friendName.toLowerCase(),
  )?.id;
  if (!meId || !friendId) {
    throw new Error('This IOU is missing a person.');
  }

  const lent = input.direction === 'lent';
  const added = addExpense(
    next,
    {
      householdId,
      date: input.date,
      note: input.note ?? (lent ? `Lent to ${friendName}` : `Borrowed from ${friendName}`),
      amountPaise: input.amountPaise,
      paidBy: lent ? meId : friendId,
      split: {
        mode: 'exact',
        paise: [
          { memberId: meId, paise: lent ? 0 : input.amountPaise },
          { memberId: friendId, paise: lent ? input.amountPaise : 0 },
        ],
      },
      categoryId: 'other',
    },
    { now, ...(options.id ? { id: options.id } : {}) },
  );
  return { state: added.state, expense: added.expense, household };
}

/** Permanently removes items soft-deleted more than the retention window ago. */
export function purgeDeleted(state: LedgerState, nowIso: string): LedgerState {
  const cutoff = Date.parse(nowIso) - DELETED_RETENTION_DAYS * 86_400_000;
  const keep = <T extends { deletedAt?: string }>(item: T) =>
    item.deletedAt === undefined || Date.parse(item.deletedAt) >= cutoff;
  return {
    ...state,
    expenses: state.expenses.filter(keep),
    settlements: state.settlements.filter(keep),
    recurring: state.recurring.filter(keep),
  };
}
