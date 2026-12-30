import type { LedgerRecords } from '@/lib/ledger/model';

/** Checks on pushed records that need the server clock or the household's member list. */

/** How far ahead of the server clock a pushed timestamp may be. Covers ordinary phone clock skew. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

/** True when no createdAt, updatedAt or deletedAt is later than now plus the allowed skew. */
export function timestampsInRange(now: string, r: LedgerRecords): boolean {
  const limit = Date.parse(now) + MAX_CLOCK_SKEW_MS;
  const all: { createdAt: string; updatedAt: string; deletedAt?: string }[] = [
    ...r.households,
    ...r.members,
    ...r.expenses,
    ...r.settlements,
    ...r.recurring,
  ];
  return all.every((x) =>
    [x.createdAt, x.updatedAt, x.deletedAt].every((t) => t === undefined || Date.parse(t) <= limit),
  );
}

/** True when every person an expense, settlement or recurring bill names is a known member id. */
export function referencesKnownMembers(known: Iterable<string>, r: LedgerRecords): boolean {
  const ids = new Set(known);
  for (const m of r.members) {
    ids.add(m.id);
  }
  const ok = (id: string) => ids.has(id);
  return (
    r.expenses.every((e) => ok(e.paidBy) && e.shares.every((s) => ok(s.memberId))) &&
    r.settlements.every((s) => ok(s.from) && ok(s.to)) &&
    r.recurring.every(
      (x) =>
        ok(x.paidBy) &&
        (x.split.mode === 'equal'
          ? x.split.memberIds.every(ok)
          : x.split.mode === 'shares'
            ? x.split.weights.every((w) => ok(w.memberId))
            : x.split.paise.every((s) => ok(s.memberId))),
    )
  );
}
