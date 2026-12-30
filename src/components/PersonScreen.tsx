'use client';

import { CATEGORY_META } from '@/lib/categories';
import { formatDate } from '@/lib/core/dates';
import { formatMoney } from '@/lib/core/money';
import { pairLedger, personSummary } from '@/lib/ledger/selectors';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { PageHeader } from './PageHeader';
import { Avatar } from './people';
import Link from 'next/link';

/** One person: what they paid, their share by category, and the running balance with you. */
export function PersonScreen({ memberId }: { memberId: string }) {
  const { state, me } = useLedger();
  const member = state.members.find((m) => m.id === memberId);
  const household = member ? state.households.find((h) => h.id === member.householdId) : undefined;
  const meId = household?.kind === 'iou' ? household.myMemberId : me?.id;

  if (!member || !household || !meId) {
    return (
      <>
        <PageHeader title="Person" back="/" />
        <div className="card p-5">
          <p className="font-display text-lg font-semibold">Could not find that person</p>
          <p className="mt-1 text-muted">They may have been removed on another phone.</p>
          <Link href="/" className="btn-primary mt-4">
            Back to Home
          </Link>
        </div>
      </>
    );
  }

  const summary = personSummary(state, household.id, member.id);
  const rows = meId === member.id ? [] : pairLedger(state, household.id, meId, member.id);
  const balance = rows.at(-1)?.runningPaise ?? 0;
  const line =
    balance > 0
      ? `${member.name} owes you ${formatMoney(balance)}`
      : balance < 0
        ? `You owe ${member.name} ${formatMoney(-balance)}`
        : 'All settled between you';

  return (
    <>
      <PageHeader title={member.name} back="/" />
      <div className="flex items-center gap-3">
        <Avatar name={member.name} size={56} />
        <p className="text-lg font-semibold" data-testid="pair-balance">
          {meId === member.id ? 'This is you' : line}
        </p>
      </div>

      <section aria-labelledby="totals-heading" className="mt-6 grid grid-cols-2 gap-3">
        <h2 id="totals-heading" className="sr-only">
          Totals
        </h2>
        <div className="card p-4">
          <p className="text-sm font-semibold text-muted">Paid for the flat</p>
          <p className="num mt-1 text-2xl font-semibold">{formatMoney(summary.paidPaise)}</p>
        </div>
        <div className="card p-4">
          <p className="text-sm font-semibold text-muted">Their share</p>
          <p className="num mt-1 text-2xl font-semibold">{formatMoney(summary.sharePaise)}</p>
        </div>
      </section>

      <section aria-labelledby="cats-heading" className="mt-6">
        <h2 id="cats-heading" className="mb-1 font-display text-xl font-semibold">
          Where their share goes
        </h2>
        {summary.byCategory.length === 0 ? (
          <p className="card p-4 text-muted">No shared expenses with {member.name} yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {summary.byCategory.map((c) => (
              <li key={c.categoryId} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
                <span>
                  <span aria-hidden="true">{CATEGORY_META[c.categoryId].emoji} </span>
                  {CATEGORY_META[c.categoryId].label}
                </span>
                <span className="num font-semibold">
                  {formatMoney(c.paise)} <span className="text-sm font-medium text-muted">{c.pct}%</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {meId !== member.id && (
        <section aria-labelledby="pair-heading" className="mt-6">
          <h2 id="pair-heading" className="mb-1 font-display text-xl font-semibold">
            Between you and {member.name}
          </h2>
          {rows.length === 0 ? (
            <p className="card p-4 text-muted">Nothing between you two yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {[...rows].reverse().map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon name={r.type === 'settlement' ? 'check' : 'list'} size={16} className="shrink-0 text-muted" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{r.label}</span>
                      <span className="text-sm text-muted">{formatDate(r.date)}</span>
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`num block font-semibold ${r.deltaPaise > 0 ? 'text-get' : 'text-owe'}`}>
                      {r.deltaPaise > 0 ? '+' : '-'}
                      {formatMoney(Math.abs(r.deltaPaise))}
                    </span>
                    <span className="num text-xs text-muted">
                      {r.runningPaise === 0 ? 'settled' : `${r.runningPaise > 0 ? 'owes you' : 'you owe'} ${formatMoney(Math.abs(r.runningPaise))}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
