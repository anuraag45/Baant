import { addMonthsAnchored } from '../core/dates';
import { addExpense, assertDate, assertPaise, resolveSplit, type ActionOptions } from './actions';
import type { CategoryId, LedgerState, Recurring, SplitSpec } from './model';

/** Safety cap so a corrupt nextDue far in the past cannot loop for ages. */
const MAX_CATCH_UP = 120;

export type RecurringInput = {
  householdId: string;
  name: string;
  amountPaise: number;
  /** First due date. The day of month becomes the anchor unless `anchorDay` is given. */
  firstDue: string;
  anchorDay?: number;
  interval?: 'monthly' | 'yearly';
  paidBy: string;
  split: SplitSpec;
  categoryId: CategoryId;
};

export function addRecurring(
  state: LedgerState,
  input: RecurringInput,
  options: ActionOptions = {},
): { state: LedgerState; recurring: Recurring } {
  if (!state.households.some((h) => h.id === input.householdId)) {
    throw new Error('Household not found.');
  }
  assertDate(input.firstDue);
  assertPaise(input.amountPaise);
  const name = input.name.trim();
  if (!name) {
    throw new Error('Bill needs a name.');
  }
  const anchorDay = input.anchorDay ?? Number(input.firstDue.slice(8, 10));
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new Error('Pick a day between 1 and 31.');
  }
  if (!state.members.some((m) => m.id === input.paidBy && m.householdId === input.householdId)) {
    throw new Error('That person is not in this household.');
  }
  // Fail now, not on the due date, if the split cannot work.
  resolveSplit(state, input.householdId, input.amountPaise, input.split);

  const now = options.now ?? new Date().toISOString();
  const recurring: Recurring = {
    id: options.id ?? crypto.randomUUID(),
    householdId: input.householdId,
    name,
    amountPaise: input.amountPaise,
    anchorDay,
    nextDue: input.firstDue,
    interval: input.interval ?? 'monthly',
    paidBy: input.paidBy,
    split: input.split,
    categoryId: input.categoryId,
    createdAt: now,
    updatedAt: now,
  };
  return { state: { ...state, recurring: [...state.recurring, recurring] }, recurring };
}

export function recurringExpenseId(recurringId: string, date: string): string {
  return `${recurringId}@${date}`;
}

/**
 * Creates an expense for every due occurrence up to `today`, catching up missed
 * periods, and moves nextDue forward. Ids are deterministic (recurringId@date), so
 * running it again, or on another device, never duplicates an expense.
 */
export function generateDueExpenses(
  state: LedgerState,
  today: string,
  options: { now?: string } = {},
): { state: LedgerState; created: string[] } {
  const now = options.now ?? new Date().toISOString();
  const step = (r: Recurring) => (r.interval === 'yearly' ? 12 : 1);
  const existing = new Set(state.expenses.map((e) => e.id));
  let next = state;
  const created: string[] = [];

  for (const original of state.recurring) {
    if (original.deletedAt || original.nextDue > today) {
      continue;
    }
    let due = original.nextDue;
    let count = 0;
    while (due <= today && count < MAX_CATCH_UP) {
      const id = recurringExpenseId(original.id, due);
      if (!existing.has(id)) {
        next = addExpense(
          next,
          {
            householdId: original.householdId,
            date: due,
            note: original.name,
            amountPaise: original.amountPaise,
            paidBy: original.paidBy,
            split: original.split,
            categoryId: original.categoryId,
            source: 'recurring',
            recurringId: original.id,
          },
          { now, id },
        ).state;
        existing.add(id);
        created.push(id);
      }
      due = addMonthsAnchored(due, step(original), original.anchorDay);
      count++;
    }
    next = {
      ...next,
      recurring: next.recurring.map((r) =>
        r.id === original.id ? { ...r, nextDue: due, updatedAt: now } : r,
      ),
    };
  }
  return { state: next, created };
}
