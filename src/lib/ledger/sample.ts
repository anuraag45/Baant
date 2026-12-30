import { addMonthsAnchored, localDate } from '../core/dates';
import { addExpense, addMember, addSettlement, createHousehold } from './actions';
import type { LedgerState } from './model';
import { addRecurring } from './recurring';

function daysAgo(today: string, days: number): string {
  const [y = 0, m = 1, d = 1] = today.split('-').map(Number);
  return localDate(new Date(y, m - 1, d - days));
}

/** A believable four-person flat so first-time users can see every screen working. */
export function sampleState(
  base: LedgerState,
  today: string,
  nowIso: string = new Date().toISOString(),
): LedgerState {
  const opts = { now: nowIso };
  const created = createHousehold(base, { name: 'Flat 4B', myName: 'Me' }, opts);
  let s = created.state;
  const householdId = created.household.id;
  const me = created.me!.id;
  const person = (name: string, upiId: string) => {
    const r = addMember(s, { householdId, name, upiId }, opts);
    s = r.state;
    return r.member.id;
  };
  const riya = person('Riya', 'riya@okhdfcbank');
  const arjun = person('Arjun', 'arjun@oksbi');
  const meera = person('Meera', 'meera@ybl');

  const spend = (
    note: string,
    rupees: number,
    paidBy: string,
    days: number,
    categoryId: 'groceries' | 'food' | 'utilities' | 'fun' | 'househelp',
  ) => {
    s = addExpense(
      s,
      {
        householdId,
        date: daysAgo(today, days),
        note,
        amountPaise: rupees * 100,
        paidBy,
        split: { mode: 'equal', memberIds: [] },
        categoryId,
      },
      opts,
    ).state;
  };
  spend('Blinkit groceries', 1240, me, 1, 'groceries');
  spend('Dinner at Truffles', 2360, riya, 3, 'food');
  spend('Electricity bill', 2810, arjun, 6, 'utilities');
  spend('Maid salary', 2400, meera, 9, 'househelp');
  spend('Movie night', 1180, arjun, 12, 'fun');
  s = addSettlement(
    s,
    { householdId, from: meera, to: me, paise: 30000, date: daysAgo(today, 2), method: 'upi' },
    opts,
  ).state;

  const rentDue = addMonthsAnchored(`${today.slice(0, 7)}-01`, 1);
  s = addRecurring(
    s,
    {
      householdId,
      name: 'Rent',
      amountPaise: 6400000,
      firstDue: rentDue,
      paidBy: arjun,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'rent',
    },
    opts,
  ).state;
  s = addRecurring(
    s,
    {
      householdId,
      name: 'Wifi',
      amountPaise: 79900,
      firstDue: daysAheadDate(today, 4),
      paidBy: riya,
      split: { mode: 'equal', memberIds: [] },
      categoryId: 'internet',
    },
    opts,
  ).state;
  return s;
}

function daysAheadDate(today: string, days: number): string {
  return daysAgo(today, -days);
}
