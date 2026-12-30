/** Ledger types. Money is integer paise. Dates are local YYYY-MM-DD strings. Timestamps are ISO strings. */

export const CATEGORY_IDS = [
  'rent',
  'groceries',
  'food',
  'utilities',
  'internet',
  'househelp',
  'travel',
  'fun',
  'other',
] as const;

export type CategoryId = (typeof CATEGORY_IDS)[number];

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && (CATEGORY_IDS as readonly string[]).includes(value);
}

export type Household = {
  id: string;
  name: string;
  currency: 'INR';
  /** 'iou' households are private two-person friend ledgers. Default is 'group'. */
  kind?: 'group' | 'iou';
  /** Local only: my member id inside an IOU household (the device member id covers the main household). */
  myMemberId?: string;
  createdAt: string;
  updatedAt: string;
};

export type Member = {
  id: string;
  householdId: string;
  name: string;
  upiId?: string;
  phone?: string;
  createdAt: string;
  updatedAt: string;
  /** Set when the person was removed from the household. Their history stays. */
  deletedAt?: string;
};

export type ExpenseSource = 'manual' | 'ai' | 'import' | 'recurring';

export type Share = { memberId: string; paise: number };

export type Expense = {
  id: string;
  householdId: string;
  date: string;
  note: string;
  amountPaise: number;
  paidBy: string;
  shares: Share[];
  categoryId: CategoryId;
  source: ExpenseSource;
  recurringId?: string;
  /** Set on expenses added from a bank statement, so importing the same line again is spotted. */
  importKey?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
};

export type SettlementMethod = 'upi' | 'cash' | 'other';

export type Settlement = {
  id: string;
  householdId: string;
  from: string;
  to: string;
  paise: number;
  date: string;
  method: SettlementMethod;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
};

/** How an amount is divided. Empty `memberIds` on an equal split means every household member. */
export type SplitSpec =
  | { mode: 'equal'; memberIds: string[] }
  | { mode: 'shares'; weights: { memberId: string; weight: number }[] }
  | { mode: 'exact'; paise: Share[] };

export type Recurring = {
  id: string;
  householdId: string;
  name: string;
  amountPaise: number;
  anchorDay: number;
  nextDue: string;
  interval: 'monthly' | 'yearly';
  paidBy: string;
  split: SplitSpec;
  categoryId: CategoryId;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
};

/** Everything that is shared and merged between devices. */
export type LedgerRecords = {
  households: Household[];
  members: Member[];
  expenses: Expense[];
  settlements: Settlement[];
  recurring: Recurring[];
};

export type LedgerState = LedgerRecords & {
  version: 1;
  /** Local only: which member of the main household is this device's owner. */
  deviceMemberId: string | null;
};

export const RECORD_KEYS = ['households', 'members', 'expenses', 'settlements', 'recurring'] as const;

export function emptyState(): LedgerState {
  return {
    version: 1,
    deviceMemberId: null,
    households: [],
    members: [],
    expenses: [],
    settlements: [],
    recurring: [],
  };
}

/** Soft-deleted items stay in the ledger this long before they are purged. */
export const DELETED_RETENTION_DAYS = 30;
