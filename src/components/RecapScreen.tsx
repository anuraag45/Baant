'use client';

import { useEffect, useState } from 'react';
import { friendlyRecap } from '@/lib/ai/client';
import { CATEGORY_META, categoryLabel } from '@/lib/categories';
import { addMonthsAnchored, financialYear } from '@/lib/core/dates';
import { formatCompact, formatMoney } from '@/lib/core/money';
import { liveExpenses, monthSummary, type MonthSummary } from '@/lib/ledger/selectors';
import { recapSentences } from '@/lib/recap';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { PageHeader } from './PageHeader';
import { personName } from './people';
import Link from 'next/link';

const MONTH_FORMAT = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' });

function monthTitle(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return MONTH_FORMAT.format(new Date(y, m - 1, 1));
}

/** Local sentences right away. A button asks Gemini for friendlier words, and the answer is remembered. */
function RecapProse({ householdId, month, summary }: { householdId: string; month: string; summary: MonthSummary }) {
  const local = recapSentences(summary);
  const storageKey = `baant:recap:${householdId}:${month}:${summary.totalPaise}`;
  const [friendly, setFriendly] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    try {
      setFriendly(localStorage.getItem(storageKey));
    } catch {
      setFriendly(null);
    }
    setState('idle');
    setMessage('');
  }, [storageKey]);

  const ask = async () => {
    setState('loading');
    const result = await friendlyRecap({
      householdId,
      month,
      total: formatMoney(summary.totalPaise),
      totalPaise: summary.totalPaise,
      categories: summary.byCategory.map((c) => ({
        label: categoryLabel(c.categoryId),
        amount: formatMoney(c.paise),
        changePct: c.changePct,
      })),
      changePct: summary.changePct,
      facts: local,
    });
    if (result.ok) {
      setFriendly(result.data.text);
      setState('idle');
      try {
        localStorage.setItem(storageKey, result.data.text);
      } catch {
        // Remembering the text is optional.
      }
    } else {
      setState('failed');
      setMessage(
        result.reason === 'quota'
          ? 'Smart wording is resting, so here is the plain version.'
          : 'Could not reword this just now. The plain version is below.',
      );
    }
  };

  return (
    <div className="mt-4 space-y-1" aria-live="polite">
      {state === 'loading' ? (
        <div role="status" className="space-y-2">
          <div className="skeleton h-5 w-full" />
          <div className="skeleton h-5 w-4/5" />
          <span className="sr-only">Finding friendlier words</span>
        </div>
      ) : friendly ? (
        <p className="text-lg font-medium">{friendly}</p>
      ) : (
        local.map((line) => (
          <p key={line} className="text-lg font-medium">
            {line}
          </p>
        ))
      )}
      {state === 'failed' && <p className="text-sm text-muted">{message}</p>}
      {!friendly && state !== 'loading' && (
        <button type="button" className="btn-text mt-2" onClick={() => void ask()}>
          Say it in friendlier words
        </button>
      )}
    </div>
  );
}

export function RecapScreen() {
  const { state, household, members, me, today } = useLedger();
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  if (!household || !me) {
    return null;
  }
  const summary = monthSummary(state, household.id, month);
  const prev = addMonthsAnchored(`${month}-01`, -1).slice(0, 7);
  const next = addMonthsAnchored(`${month}-01`, 1).slice(0, 7);

  const paid = new Map<string, number>();
  const share = new Map<string, number>();
  for (const e of liveExpenses(state, household.id)) {
    if (!e.date.startsWith(month)) {
      continue;
    }
    paid.set(e.paidBy, (paid.get(e.paidBy) ?? 0) + e.amountPaise);
    for (const s of e.shares) {
      share.set(s.memberId, (share.get(s.memberId) ?? 0) + s.paise);
    }
  }
  const top = summary.byCategory[0]?.paise ?? 1;

  return (
    <>
      <PageHeader title="Recap" eyebrow={financialYear(`${month}-01`)} />

      <div className="mb-5 flex items-center justify-between gap-2">
        <button type="button" className="btn-quiet !px-3" aria-label="Previous month" onClick={() => setMonth(prev)}>
          <Icon name="back" size={20} />
        </button>
        <p className="font-display text-xl font-semibold" aria-live="polite">
          {monthTitle(month)}
        </p>
        <button
          type="button"
          className="btn-quiet !px-3 disabled:opacity-40"
          aria-label="Next month"
          disabled={month >= currentMonth}
          onClick={() => setMonth(next)}
        >
          <Icon name="chevron" size={20} />
        </button>
      </div>

      {summary.totalPaise === 0 ? (
        <div className="card p-5">
          <p className="font-display text-lg font-semibold">A quiet month</p>
          <p className="mt-1 text-muted">
            Once the household logs spending, this page tells the story in a few plain sentences.
          </p>
          <Link href="/add" className="btn-primary mt-4">
            <Icon name="plus" size={18} /> Add an expense
          </Link>
        </div>
      ) : (
        <>
          <section className="rounded-sheet bg-sunken p-6" aria-labelledby="recap-total">
            <h2 id="recap-total" className="text-sm font-bold text-muted">
              The household spent
            </h2>
            <p className="num mt-1 font-display text-5xl font-semibold">{formatCompact(summary.totalPaise)}</p>
            <RecapProse householdId={household.id} month={month} summary={summary} />
          </section>

          <section className="mt-6" aria-labelledby="where-heading">
            <h2 id="where-heading" className="mb-2 font-display text-xl font-semibold">
              Where it went
            </h2>
            <ul className="space-y-4">
              {summary.byCategory.map((c) => (
                <li key={c.categoryId}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">
                      <span aria-hidden="true">{CATEGORY_META[c.categoryId].emoji}</span>{' '}
                      {CATEGORY_META[c.categoryId].label}
                    </span>
                    <span className="num font-semibold">{formatMoney(c.paise)}</span>
                  </div>
                  <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden="true">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, Math.round((c.paise * 100) / top))}%` }} />
                  </div>
                  {c.changePct !== null && c.changePct !== 0 && (
                    <p className="mt-1 text-xs font-semibold text-muted">
                      {c.changePct > 0 ? 'Up' : 'Down'} {Math.abs(c.changePct)}% from last month
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="mt-6" aria-labelledby="who-heading">
            <h2 id="who-heading" className="mb-1 font-display text-xl font-semibold">
              Who paid, who used
            </h2>
            <ul className="divide-y divide-line">
              {members.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="font-semibold">{personName(members, m.id, me.id)}</span>
                  <span className="text-right text-sm text-muted">
                    <span className="num block">paid {formatMoney(paid.get(m.id) ?? 0)}</span>
                    <span className="num block">share {formatMoney(share.get(m.id) ?? 0)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}
