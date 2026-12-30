import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { LedgerProvider } from '@/components/LedgerProvider';
import { ToastHost } from '@/components/Toast';
import { addExpense, addMember, createHousehold } from '@/lib/ledger/actions';
import type { LedgerState } from '@/lib/ledger/model';
import { eraseState, updateState } from '@/lib/ledger/store';

export const TODAY = '2025-06-15';

export function resetStore(): void {
  localStorage.clear();
  sessionStorage.clear();
  eraseState();
}

export type Flat = { me: string; riya: string; arjun: string; meera: string; householdId: string };

/** Me, Riya, Arjun and Meera in one household, stored through the real store. */
export function seedFlat(extra?: (state: LedgerState, flat: Flat) => LedgerState): Flat {
  const flat = { me: '', riya: '', arjun: '', meera: '', householdId: '' };
  updateState((base) => {
    const created = createHousehold(base, { name: 'Flat 4B', myName: 'Aman' });
    let s = created.state;
    flat.householdId = created.household.id;
    flat.me = created.me!.id;
    for (const [key, name] of [['riya', 'Riya'], ['arjun', 'Arjun'], ['meera', 'Meera']] as const) {
      const r = addMember(s, { householdId: flat.householdId, name, upiId: key === 'riya' ? undefined : `${key}@oksbi` });
      s = r.state;
      flat[key] = r.member.id;
    }
    return extra ? extra(s, flat) : s;
  });
  return flat;
}

export function spend(state: LedgerState, flat: Flat, rupees: number, paidBy: string, note = 'Groceries'): LedgerState {
  return addExpense(state, {
    householdId: flat.householdId,
    date: TODAY,
    note,
    amountPaise: rupees * 100,
    paidBy,
    split: { mode: 'equal', memberIds: [] },
    categoryId: 'groceries',
  }).state;
}

export function renderInLedger(ui: ReactNode) {
  return render(
    <LedgerProvider>
      {ui}
      <ToastHost />
    </LedgerProvider>,
  );
}
