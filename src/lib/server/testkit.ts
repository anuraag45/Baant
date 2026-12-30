import type { Expense, Household, LedgerRecords, Member } from '@/lib/ledger/model';
import { emptyRecords } from './schema';

/** Small builders shared by server tests. */

export const T0 = '2025-06-01T10:00:00.000Z';

export function at(minutes: number): string {
  return new Date(Date.parse(T0) + minutes * 60_000).toISOString();
}

export function house(id = 'h1', when = T0): Household {
  return { id, name: 'Flat 4B', currency: 'INR', createdAt: when, updatedAt: when };
}

export function member(id: string, name: string, householdId = 'h1', when = T0): Member {
  return { id, householdId, name, createdAt: when, updatedAt: when };
}

export function expense(id: string, amountPaise: number, when: string, extra: Partial<Expense> = {}): Expense {
  const half = Math.floor(amountPaise / 2);
  return {
    id,
    householdId: 'h1',
    date: '2025-06-01',
    note: id,
    amountPaise,
    paidBy: 'm1',
    shares: [
      { memberId: 'm1', paise: amountPaise - half },
      { memberId: 'm2', paise: half },
    ],
    categoryId: 'groceries',
    source: 'manual',
    createdAt: when,
    updatedAt: when,
    ...extra,
  };
}

export function records(parts: Partial<LedgerRecords>): LedgerRecords {
  return { ...emptyRecords(), ...parts };
}
