import { z } from 'zod';
import { CATEGORY_IDS, type LedgerRecords } from '@/lib/ledger/model';

/** Validation for records that cross the network. Unknown keys are dropped. */

export const MAX_RECORDS_PER_REQUEST = 500;
export const MAX_BODY_BYTES = 1_000_000;

const id = z.string().regex(/^[A-Za-z0-9_.:@-]{1,100}$/);
const text = (max: number) => z.string().max(max);
const isoTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const paise = z.number().int().safe().min(1);
const paiseOrZero = z.number().int().safe().min(0);
const category = z.enum(CATEGORY_IDS);

const base = {
  id,
  createdAt: isoTime,
  updatedAt: isoTime,
  deletedAt: isoTime.optional(),
};

const share = z.object({ memberId: id, paise: paiseOrZero });

// Households are never deleted, so they carry no deletedAt.
const { deletedAt: _unused, ...baseKept } = base;
void _unused;

const household = z.object({
  ...baseKept,
  name: text(80),
  currency: z.literal('INR'),
  kind: z.enum(['group', 'iou']).optional(),
});

// Members can be soft-removed, so they keep deletedAt. Households never are.
const member = z.object({
  ...base,
  householdId: id,
  name: text(60),
  upiId: text(80).optional(),
  phone: text(20).optional(),
});

const expense = z
  .object({
    ...base,
    householdId: id,
    date: day,
    note: text(200),
    amountPaise: paise,
    paidBy: id,
    shares: z.array(share).max(50),
    categoryId: category,
    source: z.enum(['manual', 'ai', 'import', 'recurring']),
    recurringId: id.optional(),
    importKey: id.optional(),
  })
  .refine((e) => e.shares.reduce((sum, s) => sum + s.paise, 0) === e.amountPaise, {
    message: 'Shares must add up to the amount.',
  });

const settlement = z.object({
  ...base,
  householdId: id,
  from: id,
  to: id,
  paise,
  date: day,
  method: z.enum(['upi', 'cash', 'other']),
});

const split = z.union([
  z.object({ mode: z.literal('equal'), memberIds: z.array(id).max(50) }),
  z.object({
    mode: z.literal('shares'),
    weights: z.array(z.object({ memberId: id, weight: z.number().int().safe().min(0).max(100000) })).max(50),
  }),
  z.object({ mode: z.literal('exact'), paise: z.array(share).max(50) }),
]);

const recurring = z.object({
  ...base,
  householdId: id,
  name: text(80),
  amountPaise: paise,
  anchorDay: z.number().int().min(1).max(31),
  nextDue: day,
  interval: z.enum(['monthly', 'yearly']),
  paidBy: id,
  split,
  categoryId: category,
});

export const recordsSchema = z
  .object({
    households: z.array(household).max(1).default([]),
    members: z.array(member).max(MAX_RECORDS_PER_REQUEST).default([]),
    expenses: z.array(expense).max(MAX_RECORDS_PER_REQUEST).default([]),
    settlements: z.array(settlement).max(MAX_RECORDS_PER_REQUEST).default([]),
    recurring: z.array(recurring).max(MAX_RECORDS_PER_REQUEST).default([]),
  })
  .refine((r) => countRecords(r) <= MAX_RECORDS_PER_REQUEST, { message: 'Too many records in one request.' });

export function countRecords(r: LedgerRecords): number {
  return r.households.length + r.members.length + r.expenses.length + r.settlements.length + r.recurring.length;
}

export function emptyRecords(): LedgerRecords {
  return { households: [], members: [], expenses: [], settlements: [], recurring: [] };
}

/** True when every record belongs to this household. */
export function belongsTo(householdId: string, r: LedgerRecords): boolean {
  return (
    r.households.every((h) => h.id === householdId) &&
    r.members.every((m) => m.householdId === householdId) &&
    r.expenses.every((e) => e.householdId === householdId) &&
    r.settlements.every((s) => s.householdId === householdId) &&
    r.recurring.every((x) => x.householdId === householdId)
  );
}

export const idSchema = id;
