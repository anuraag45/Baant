import { addMonthsAnchored, daysBetween } from '../core/dates';
import { minimalTransfers } from '../core/simplify';
import { groupNets, type Transfer } from '../core/splits';
import type {
  CategoryId,
  Expense,
  LedgerState,
  Recurring,
  Settlement,
} from './model';
import { DELETED_RETENTION_DAYS } from './model';

/** Read-only views over the ledger. Positive paise = is owed, negative = owes. */

export function liveExpenses(state: LedgerState, householdId: string): Expense[] {
  return state.expenses.filter((e) => e.householdId === householdId && !e.deletedAt);
}

export function liveSettlements(state: LedgerState, householdId: string): Settlement[] {
  return state.settlements.filter((s) => s.householdId === householdId && !s.deletedAt);
}

export function netBalances(state: LedgerState, householdId: string): Record<string, number> {
  const ids = state.members.filter((m) => m.householdId === householdId).map((m) => m.id);
  return groupNets(
    ids,
    liveExpenses(state, householdId).map((e) => ({
      paidBy: e.paidBy,
      shares: e.shares.map((s) => ({ personId: s.memberId, paise: s.paise })),
    })),
    liveSettlements(state, householdId).map((s) => ({ from: s.from, to: s.to, paise: s.paise })),
  );
}

/** The fewest-ish payments that would settle everyone. */
export function suggestedTransfers(state: LedgerState, householdId: string): Transfer[] {
  return minimalTransfers(netBalances(state, householdId));
}

export type PersonBalance = { memberId: string; paise: number };

/** Direct balance between `meId` and each other member. Positive = they owe me. */
export function perPersonBalance(
  state: LedgerState,
  householdId: string,
  meId: string,
): PersonBalance[] {
  const owed: Record<string, number> = {};
  for (const m of state.members) {
    if (m.householdId === householdId && m.id !== meId) {
      owed[m.id] = 0;
    }
  }
  const add = (memberId: string, paise: number) => {
    if (memberId in owed) {
      owed[memberId] = (owed[memberId] ?? 0) + paise;
    }
  };

  for (const e of liveExpenses(state, householdId)) {
    if (e.paidBy === meId) {
      e.shares.forEach((s) => add(s.memberId, s.paise));
    } else {
      const mine = e.shares.find((s) => s.memberId === meId);
      if (mine) {
        add(e.paidBy, -mine.paise);
      }
    }
  }
  for (const s of liveSettlements(state, householdId)) {
    if (s.from === meId) {
      add(s.to, s.paise);
    } else if (s.to === meId) {
      add(s.from, -s.paise);
    }
  }
  return Object.entries(owed).map(([memberId, paise]) => ({ memberId, paise }));
}

export type BalanceSummary = {
  /** Total others owe me. */
  getPaise: number;
  /** Total I owe others. */
  owePaise: number;
  netPaise: number;
  status: 'settled' | 'get' | 'owe';
};

export function myBalanceSummary(
  state: LedgerState,
  householdId: string,
  meId: string,
): BalanceSummary {
  const people = perPersonBalance(state, householdId, meId);
  const getPaise = people.reduce((sum, p) => sum + Math.max(p.paise, 0), 0);
  const owePaise = people.reduce((sum, p) => sum + Math.max(-p.paise, 0), 0);
  const netPaise = getPaise - owePaise;
  const status = netPaise > 0 ? 'get' : netPaise < 0 ? 'owe' : 'settled';
  return { getPaise, owePaise, netPaise, status };
}

export type ActivityItem =
  | { type: 'expense'; id: string; date: string; sortKey: string; expense: Expense }
  | { type: 'settlement'; id: string; date: string; sortKey: string; settlement: Settlement };

/** Newest first: expenses and settlements together, deleted ones hidden. */
export function activityFeed(state: LedgerState, householdId: string, limit?: number): ActivityItem[] {
  const items: ActivityItem[] = [
    ...liveExpenses(state, householdId).map(
      (expense): ActivityItem => ({
        type: 'expense',
        id: expense.id,
        date: expense.date,
        sortKey: expense.createdAt,
        expense,
      }),
    ),
    ...liveSettlements(state, householdId).map(
      (settlement): ActivityItem => ({
        type: 'settlement',
        id: settlement.id,
        date: settlement.date,
        sortKey: settlement.createdAt,
        settlement,
      }),
    ),
  ];
  items.sort(
    (a, b) =>
      b.date.localeCompare(a.date) || b.sortKey.localeCompare(a.sortKey) || a.id.localeCompare(b.id),
  );
  return limit === undefined ? items : items.slice(0, limit);
}

/** Soft-deleted expenses and payments still inside the 30-day window, newest deletion first. */
export function recentlyDeleted(
  state: LedgerState,
  householdId: string,
  nowIso: string,
): { type: 'expense' | 'settlement'; id: string; deletedAt: string }[] {
  const cutoff = Date.parse(nowIso) - DELETED_RETENTION_DAYS * 86_400_000;
  const rows = [
    ...state.expenses
      .filter((e) => e.householdId === householdId && e.deletedAt)
      .map((e) => ({ type: 'expense' as const, id: e.id, deletedAt: e.deletedAt! })),
    ...state.settlements
      .filter((s) => s.householdId === householdId && s.deletedAt)
      .map((s) => ({ type: 'settlement' as const, id: s.id, deletedAt: s.deletedAt! })),
  ];
  return rows
    .filter((r) => Date.parse(r.deletedAt) >= cutoff)
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || a.id.localeCompare(b.id));
}

export type MonthSummary = {
  month: string;
  totalPaise: number;
  byCategory: { categoryId: CategoryId; paise: number; previousPaise: number; changePct: number | null }[];
  previousTotalPaise: number;
  /** Whole-number percent change versus last month, or null when last month had no spending. */
  changePct: number | null;
};

function previousMonth(month: string): string {
  return addMonthsAnchored(`${month}-01`, -1).slice(0, 7);
}

function totalsByCategory(expenses: Expense[], month: string): Map<CategoryId, number> {
  const totals = new Map<CategoryId, number>();
  for (const e of expenses) {
    if (e.date.startsWith(month)) {
      totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + e.amountPaise);
    }
  }
  return totals;
}

function pctChange(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
}

/** Spending for one month (`YYYY-MM`) by category, compared with the month before. */
export function monthSummary(state: LedgerState, householdId: string, month: string): MonthSummary {
  const expenses = liveExpenses(state, householdId);
  const current = totalsByCategory(expenses, month);
  const previous = totalsByCategory(expenses, previousMonth(month));
  const sum = (m: Map<CategoryId, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const totalPaise = sum(current);
  const previousTotalPaise = sum(previous);

  const byCategory = [...current.entries()]
    .map(([categoryId, paise]) => ({
      categoryId,
      paise,
      previousPaise: previous.get(categoryId) ?? 0,
      changePct: pctChange(paise, previous.get(categoryId) ?? 0),
    }))
    .sort((a, b) => b.paise - a.paise || a.categoryId.localeCompare(b.categoryId));

  return {
    month,
    totalPaise,
    byCategory,
    previousTotalPaise,
    changePct: pctChange(totalPaise, previousTotalPaise),
  };
}

export type DueSoonItem = { recurring: Recurring; daysUntil: number };

/** Recurring bills due within `withinDays` of today (overdue ones included), soonest first. */
export function dueSoon(
  state: LedgerState,
  householdId: string,
  today: string,
  withinDays = 7,
): DueSoonItem[] {
  return state.recurring
    .filter((r) => r.householdId === householdId && !r.deletedAt)
    .map((recurring) => ({ recurring, daysUntil: daysBetween(today, recurring.nextDue) }))
    .filter((item) => item.daysUntil <= withinDays)
    .sort((a, b) => a.daysUntil - b.daysUntil || a.recurring.id.localeCompare(b.recurring.id));
}

export type PersonSummary = {
  memberId: string;
  /** Total of expenses this person paid for. */
  paidPaise: number;
  /** Total of this person's shares across expenses. */
  sharePaise: number;
  /** Net across the whole household. Positive = is owed. */
  netPaise: number;
  /** This person's shares by category, biggest first, with percent of their total. */
  byCategory: { categoryId: CategoryId; paise: number; pct: number }[];
};

export function personSummary(state: LedgerState, householdId: string, memberId: string): PersonSummary {
  let paidPaise = 0;
  let sharePaise = 0;
  const cats = new Map<CategoryId, number>();
  for (const e of liveExpenses(state, householdId)) {
    if (e.paidBy === memberId) {
      paidPaise += e.amountPaise;
    }
    for (const s of e.shares) {
      if (s.memberId === memberId && s.paise > 0) {
        sharePaise += s.paise;
        cats.set(e.categoryId, (cats.get(e.categoryId) ?? 0) + s.paise);
      }
    }
  }
  const byCategory = [...cats.entries()]
    .map(([categoryId, paise]) => ({ categoryId, paise, pct: Math.round((paise / sharePaise) * 100) }))
    .sort((a, b) => b.paise - a.paise || a.categoryId.localeCompare(b.categoryId));
  return {
    memberId,
    paidPaise,
    sharePaise,
    netPaise: netBalances(state, householdId)[memberId] ?? 0,
    byCategory,
  };
}

export type PairEntry = {
  id: string;
  type: 'expense' | 'settlement';
  date: string;
  label: string;
  /** Change in what they owe me. Positive = they owe me more. */
  deltaPaise: number;
  /** What they owe me after this entry. Positive = they owe me. */
  runningPaise: number;
};

/** Everything between two people, oldest first, with the balance after each line. */
export function pairLedger(
  state: LedgerState,
  householdId: string,
  meId: string,
  otherId: string,
): PairEntry[] {
  const raw: { id: string; type: 'expense' | 'settlement'; date: string; sortKey: string; label: string; delta: number }[] = [];
  for (const e of liveExpenses(state, householdId)) {
    const mine = e.shares.find((s) => s.memberId === meId)?.paise ?? 0;
    const theirs = e.shares.find((s) => s.memberId === otherId)?.paise ?? 0;
    let delta = 0;
    if (e.paidBy === meId) {
      delta = theirs;
    } else if (e.paidBy === otherId) {
      delta = -mine;
    }
    if (delta !== 0) {
      raw.push({ id: e.id, type: 'expense', date: e.date, sortKey: e.createdAt, label: e.note || 'Expense', delta });
    }
  }
  for (const s of liveSettlements(state, householdId)) {
    if (s.from === meId && s.to === otherId) {
      raw.push({ id: s.id, type: 'settlement', date: s.date, sortKey: s.createdAt, label: 'You paid', delta: s.paise });
    } else if (s.from === otherId && s.to === meId) {
      raw.push({ id: s.id, type: 'settlement', date: s.date, sortKey: s.createdAt, label: 'They paid you', delta: -s.paise });
    }
  }
  raw.sort((a, b) => a.date.localeCompare(b.date) || a.sortKey.localeCompare(b.sortKey) || a.id.localeCompare(b.id));
  let running = 0;
  return raw.map((r) => {
    running += r.delta;
    return { id: r.id, type: r.type, date: r.date, label: r.label, deltaPaise: r.delta, runningPaise: running };
  });
}
