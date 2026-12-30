import type { Expense, Household, Member, Recurring, Settlement, SplitSpec } from '@/lib/ledger/model';

/** Row <-> record mapping for the Prisma schema. Money is BigInt paise in the database. */

type Nullable<T> = T | null;

function opt<K extends string, V>(key: K, value: Nullable<V> | undefined): { [P in K]?: V } {
  return (value === null || value === undefined ? {} : { [key]: value }) as { [P in K]?: V };
}

export const toBig = (n: number): bigint => BigInt(n);

export function toNumber(n: bigint): number {
  const value = Number(n);
  if (!Number.isSafeInteger(value)) {
    throw new Error('Stored amount is too large.');
  }
  return value;
}

export type HouseholdRow = {
  id: string;
  name: string;
  currency: string;
  kind: Nullable<string>;
  createdAt: string;
  updatedAt: string;
};

export function householdToRow(r: Household, rev: number) {
  return {
    id: r.id,
    name: r.name,
    currency: r.currency,
    kind: r.kind ?? null,
    rev,
    hasRecord: true,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: null as Nullable<string>,
  };
}

export function householdFromRow(row: HouseholdRow): Household {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    name: row.name,
    currency: 'INR',
    ...(row.kind === 'group' || row.kind === 'iou' ? { kind: row.kind } : {}),
  };
}

export type MemberRow = {
  id: string;
  householdId: string;
  name: string;
  upiId: Nullable<string>;
  phone: Nullable<string>;
  createdAt: string;
  updatedAt: string;
  deletedAt: Nullable<string>;
};

export function memberToRow(r: Member, rev: number) {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    upiId: r.upiId ?? null,
    phone: r.phone ?? null,
    rev,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt ?? null,
  };
}

export function memberFromRow(row: MemberRow): Member {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    householdId: row.householdId,
    name: row.name,
    ...opt('upiId', row.upiId),
    ...opt('phone', row.phone),
    ...opt('deletedAt', row.deletedAt),
  };
}

export type ExpenseRow = {
  id: string;
  householdId: string;
  date: string;
  note: string;
  amountPaise: bigint;
  paidBy: string;
  categoryId: string;
  source: string;
  recurringId: Nullable<string>;
  importKey: Nullable<string>;
  createdAt: string;
  updatedAt: string;
  deletedAt: Nullable<string>;
  shares: { memberId: string; paise: bigint }[];
};

export function expenseToRow(r: Expense, rev: number) {
  return {
    id: r.id,
    householdId: r.householdId,
    date: r.date,
    note: r.note,
    amountPaise: toBig(r.amountPaise),
    paidBy: r.paidBy,
    categoryId: r.categoryId,
    source: r.source,
    recurringId: r.recurringId ?? null,
    importKey: r.importKey ?? null,
    rev,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt ?? null,
  };
}

export function sharesToRows(r: Expense) {
  return r.shares.map((s) => ({ memberId: s.memberId, paise: toBig(s.paise) }));
}

export function expenseFromRow(row: ExpenseRow): Expense {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...opt('deletedAt', row.deletedAt),
    householdId: row.householdId,
    date: row.date,
    note: row.note,
    amountPaise: toNumber(row.amountPaise),
    paidBy: row.paidBy,
    shares: [...row.shares]
      .sort((a, b) => (a.memberId < b.memberId ? -1 : 1))
      .map((s) => ({ memberId: s.memberId, paise: toNumber(s.paise) })),
    categoryId: row.categoryId as Expense['categoryId'],
    source: row.source as Expense['source'],
    ...opt('recurringId', row.recurringId),
    ...opt('importKey', row.importKey),
  } as Expense;
}

export type SettlementRow = {
  id: string;
  householdId: string;
  fromMember: string;
  toMember: string;
  paise: bigint;
  date: string;
  method: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: Nullable<string>;
};

export function settlementToRow(r: Settlement, rev: number) {
  return {
    id: r.id,
    householdId: r.householdId,
    fromMember: r.from,
    toMember: r.to,
    paise: toBig(r.paise),
    date: r.date,
    method: r.method,
    rev,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt ?? null,
  };
}

export function settlementFromRow(row: SettlementRow): Settlement {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...opt('deletedAt', row.deletedAt),
    householdId: row.householdId,
    from: row.fromMember,
    to: row.toMember,
    paise: toNumber(row.paise),
    date: row.date,
    method: row.method as Settlement['method'],
  } as Settlement;
}

export type RecurringRow = {
  id: string;
  householdId: string;
  name: string;
  amountPaise: bigint;
  anchorDay: number;
  nextDue: string;
  interval: string;
  paidBy: string;
  split: unknown;
  categoryId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: Nullable<string>;
};

export function recurringToRow(r: Recurring, rev: number) {
  return {
    id: r.id,
    householdId: r.householdId,
    name: r.name,
    amountPaise: toBig(r.amountPaise),
    anchorDay: r.anchorDay,
    nextDue: r.nextDue,
    interval: r.interval,
    paidBy: r.paidBy,
    split: r.split as unknown as object,
    categoryId: r.categoryId,
    rev,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt ?? null,
  };
}

export function recurringFromRow(row: RecurringRow): Recurring {
  return {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...opt('deletedAt', row.deletedAt),
    householdId: row.householdId,
    name: row.name,
    amountPaise: toNumber(row.amountPaise),
    anchorDay: row.anchorDay,
    nextDue: row.nextDue,
    interval: row.interval as Recurring['interval'],
    paidBy: row.paidBy,
    split: row.split as SplitSpec,
    categoryId: row.categoryId as Recurring['categoryId'],
  } as Recurring;
}
