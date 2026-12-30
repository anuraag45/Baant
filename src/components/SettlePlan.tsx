'use client';

import { formatMoney } from '@/lib/core/money';
import { addSettlement } from '@/lib/ledger/actions';
import { suggestedTransfers } from '@/lib/ledger/selectors';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { personName } from './people';
import { useT } from './useT';

/** The fewest payments that clear the whole flat. Hidden when one payment or none would do. */
export function SettlePlan() {
  const { state, household, allMembers, me, commit, today } = useLedger();
  const t = useT();
  if (!household || !me) {
    return null;
  }
  const transfers = suggestedTransfers(state, household.id);
  if (transfers.length < 2) {
    return null;
  }
  const name = (id: string) => personName(allMembers, id, me.id);
  const verb = (id: string) => (id === me.id ? 'pay' : 'pays');

  return (
    <section aria-labelledby="plan-heading" className="card mt-6 p-5">
      <h2 id="plan-heading" className="font-display text-xl font-semibold">
        {t('home.plan', { n: transfers.length })}
      </h2>
      <p className="mt-1 text-sm text-muted">The fewest payments that clear the whole flat.</p>
      <ul className="mt-2 divide-y divide-line">
        {transfers.map((t) => (
          <li key={`${t.from}-${t.to}`} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="font-semibold">{name(t.from)}</span> {verb(t.from)}{' '}
              <span className="font-semibold">{name(t.to)}</span>{' '}
              <span className="num font-semibold">{formatMoney(t.paise)}</span>
            </span>
            <button
              type="button"
              className="btn-quiet shrink-0 !px-4 !py-2 text-sm"
              aria-label={`Mark ${name(t.from)} paying ${name(t.to)} ${formatMoney(t.paise)} as paid`}
              onClick={() =>
                commit(
                  (s) =>
                    addSettlement(s, {
                      householdId: household.id,
                      from: t.from,
                      to: t.to,
                      paise: t.paise,
                      date: today,
                      method: 'other',
                    }).state,
                  `Marked ${formatMoney(t.paise)} from ${name(t.from)} to ${name(t.to)} as paid.`,
                )
              }
            >
              <Icon name="check" size={16} /> Paid
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
