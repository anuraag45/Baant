'use client';

import Link from 'next/link';
import { useState } from 'react';
import { formatCompact, formatMoney } from '@/lib/core/money';
import {
  activityFeed,
  dueSoon,
  liveExpenses,
  myBalanceSummary,
  perPersonBalance,
} from '@/lib/ledger/selectors';
import { ActivityRow } from './ActivityRow';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { IconLink, PageHeader } from './PageHeader';
import { PersonRow } from './PeopleRows';
import { SettlePlan } from './SettlePlan';
import { SettleSheet, type SettleTarget } from './SettleSheet';
import { SyncChip } from './SyncChip';
import { useT } from './useT';

export function dueText(daysUntil: number): string {
  if (daysUntil < 0) {
    return `${-daysUntil} ${daysUntil === -1 ? 'day' : 'days'} late`;
  }
  if (daysUntil === 0) {
    return 'due today';
  }
  return daysUntil === 1 ? 'due tomorrow' : `due in ${daysUntil} days`;
}

export function HomeScreen() {
  const { state, household, members, allMembers, me, today } = useLedger();
  const [settling, setSettling] = useState<SettleTarget | null>(null);
  const t = useT();
  if (!household || !me) {
    return null;
  }
  const summary = myBalanceSummary(state, household.id, me.id);
  const balances = perPersonBalance(state, household.id, me.id)
    // A removed person stays listed while a balance with them is open (an edit made offline can
    // add one after they were removed), so it can still be settled.
    .map((b) => ({ ...b, member: allMembers.find((m) => m.id === b.memberId)! }))
    .filter((b) => b.member && (!b.member.deletedAt || b.paise !== 0))
    .map((b) => (b.member.deletedAt ? { ...b, member: { ...b.member, name: `${b.member.name} (removed)` } } : b))
    .sort((a, b) => Math.abs(b.paise) - Math.abs(a.paise) || a.member.name.localeCompare(b.member.name));
  const due = dueSoon(state, household.id, today, 7);
  const recent = activityFeed(state, household.id, 5);
  const hasExpenses = liveExpenses(state, household.id).length > 0;
  const friends = state.households
    .filter((h) => h.kind === 'iou' && h.myMemberId)
    .map((h) => ({
      household: h,
      rows: perPersonBalance(state, h.id, h.myMemberId!).map((b) => ({
        ...b,
        member: state.members.find((m) => m.id === b.memberId)!,
      })),
    }))
    .flatMap((f) => f.rows.filter((r) => r.member).map((r) => ({ ...r, household: f.household })))
    .filter((r) => r.paise !== 0);

  const hero =
    summary.status === 'get'
      ? {
          icon: 'arrowDown' as const,
          kicker: t('home.get'),
          amount: formatCompact(summary.netPaise),
          line: t(balances.filter((b) => b.paise > 0).length === 1 ? 'home.getLine.one' : 'home.getLine.many'),
          tone: 'bg-get-soft text-get',
        }
      : summary.status === 'owe'
        ? {
            icon: 'arrowUp' as const,
            kicker: t('home.owe'),
            amount: formatCompact(-summary.netPaise),
            line: t('home.oweLine'),
            tone: 'bg-owe-soft text-owe',
          }
        : {
            icon: 'smile' as const,
            kicker: t('home.settled'),
            amount: formatMoney(0),
            line: hasExpenses ? t('home.settledLine') : t('home.nothingYet'),
            tone: 'bg-sunken text-ink',
          };

  return (
    <>
      <PageHeader
        eyebrow={`Hi ${me.name}`}
        title={household.name}
        actions={
          <>
            <SyncChip />
            <IconLink href="/settings" label="Settings" icon="gear" />
          </>
        }
      />

      <section aria-labelledby="balance-heading" className={`rounded-sheet p-6 ${hero.tone}`}>
        <h2 id="balance-heading" className="flex items-center gap-2 text-base font-bold">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface/70">
            <Icon name={hero.icon} size={18} />
          </span>
          {hero.kicker}
        </h2>
        <p className="num mt-3 font-display text-6xl font-semibold leading-none tracking-tight" data-testid="net-amount">
          {hero.amount}
        </p>
        <p className="mt-3 text-sm font-semibold opacity-90">{hero.line}</p>
      </section>

      {balances.length === 0 ? (
        <section className="card mt-6 p-5">
          <h2 className="font-display text-xl font-semibold">Add your flatmates</h2>
          <p className="mt-1 text-muted">
            Baant works out who owes whom as soon as there is someone to split with.
          </p>
          <Link href="/settings" className="btn-primary mt-4">
            <Icon name="users" size={18} /> Add people
          </Link>
        </section>
      ) : (
        <section aria-labelledby="people-heading" className="mt-6">
          <h2 id="people-heading" className="mb-1 font-display text-xl font-semibold">
            {t('home.whoOwes')}
          </h2>
          <ul className="divide-y divide-line">
            {balances.map((b) => (
              <PersonRow
                key={b.memberId}
                member={b.member}
                paise={b.paise}
                householdName={household.name}
                householdId={household.id}
                meId={me.id}
                onSettle={setSettling}
              />
            ))}
          </ul>
        </section>
      )}

      <SettlePlan />

      {friends.length > 0 && (
        <section aria-labelledby="friends-heading" className="mt-6">
          <h2 id="friends-heading" className="mb-1 font-display text-xl font-semibold">
            Friend IOUs
          </h2>
          <ul className="divide-y divide-line">
            {friends.map((f) => (
              <PersonRow
                key={f.household.id}
                member={f.member}
                paise={f.paise}
                householdName={f.household.name}
                householdId={f.household.id}
                meId={f.household.myMemberId!}
                onSettle={setSettling}
              />
            ))}
          </ul>
        </section>
      )}

      {due.length > 0 && (
        <section aria-labelledby="due-heading" className="mt-6">
          <h2 id="due-heading" className="mb-2 font-display text-xl font-semibold">
            {t('home.dueSoon')}
          </h2>
          <ul className="-mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1">
            {due.map(({ recurring, daysUntil }) => (
              <li key={recurring.id} className="snap-start">
                <Link
                  href="/bills"
                  className="card flex min-h-[44px] w-40 flex-col gap-1 p-4"
                >
                  <span className="font-semibold">{recurring.name}</span>
                  <span className="num text-lg font-semibold">{formatMoney(recurring.amountPaise)}</span>
                  <span className={`text-xs font-semibold ${daysUntil < 0 ? 'text-owe' : 'text-muted'}`}>
                    {dueText(daysUntil)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="recent-heading" className="mt-6">
        <div className="flex items-center justify-between">
          <h2 id="recent-heading" className="font-display text-xl font-semibold">
            {t('home.latest')}
          </h2>
          {recent.length > 0 && (
            <Link href="/activity" className="btn-text">
              {t('home.seeAll')} <Icon name="chevron" size={14} />
            </Link>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="card mt-2 p-5">
            <p className="font-display text-lg font-semibold">No expenses yet</p>
            <p className="mt-1 text-muted">
              Tap the big + and type an amount. It splits equally with everyone and takes three taps.
            </p>
            <Link href="/add" className="btn-primary mt-4">
              <Icon name="plus" size={18} /> Add your first expense
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {recent.map((item) => (
              <li key={item.id}>
                <ActivityRow item={item} members={allMembers} meId={me.id} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <SettleSheet target={settling} onClose={() => setSettling(null)} />
    </>
  );
}
