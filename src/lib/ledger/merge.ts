import type { LedgerRecords, LedgerState } from './model';

type Record_ = { id: string; updatedAt: string; deletedAt?: string };

/**
 * Picks the winner between two versions of the same record.
 * Newer updatedAt wins. On a tie a tombstone wins, then the larger JSON text, so the
 * result never depends on argument order.
 */
export function pickNewer<T extends Record_>(a: T, b: T): T {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt > b.updatedAt ? a : b;
  }
  const aDeleted = a.deletedAt !== undefined;
  const bDeleted = b.deletedAt !== undefined;
  if (aDeleted !== bDeleted) {
    return aDeleted ? a : b;
  }
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function mergeList<T extends Record_>(left: T[], right: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of [...left, ...right]) {
    const existing = byId.get(item.id);
    byId.set(item.id, existing ? pickNewer(existing, item) : item);
  }
  return [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/**
 * Last-writer-wins merge of two sets of shared records, per id, with tombstones
 * (a deleted record is just a record with deletedAt and a newer updatedAt).
 * Commutative, associative and idempotent.
 */
export function mergeLedgers(a: LedgerRecords, b: LedgerRecords): LedgerRecords {
  return {
    households: mergeList(a.households, b.households),
    members: mergeList(a.members, b.members),
    expenses: mergeList(a.expenses, b.expenses),
    settlements: mergeList(a.settlements, b.settlements),
    recurring: mergeList(a.recurring, b.recurring),
  };
}

/** Merges shared records from another device into local state, keeping local-only fields. */
export function mergeIntoState(local: LedgerState, remote: LedgerRecords): LedgerState {
  const merged = mergeLedgers(local, remote);
  // Households carry a local-only myMemberId; keep the local one when the winner lacks it.
  const localHouseholds = new Map(local.households.map((h) => [h.id, h]));
  const households = merged.households.map((h) => {
    const mine = localHouseholds.get(h.id)?.myMemberId;
    return mine && !h.myMemberId ? { ...h, myMemberId: mine } : h;
  });
  return { ...local, ...merged, households };
}

/** Strips local-only fields before sending records to another device. */
export function sharedRecords(state: LedgerState): LedgerRecords {
  return {
    households: state.households.map((h) => {
      const { myMemberId: _mine, ...rest } = h;
      void _mine;
      return rest;
    }),
    members: state.members,
    expenses: state.expenses,
    settlements: state.settlements,
    recurring: state.recurring,
  };
}
