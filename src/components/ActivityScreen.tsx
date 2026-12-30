'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { clearConflicts, conflictText, dismissConflict, getConflicts, getServerConflicts, subscribeConflicts } from '@/lib/ledger/conflicts';
import { CATEGORY_META } from '@/lib/categories';
import { formatDate } from '@/lib/core/dates';
import { daysBetween } from '@/lib/core/dates';
import { formatMoney } from '@/lib/core/money';
import { deleteExpense, deleteSettlement, restoreExpense, restoreSettlement } from '@/lib/ledger/actions';
import { CATEGORY_IDS, type CategoryId } from '@/lib/ledger/model';
import { activityFeed, recentlyDeleted, type ActivityItem } from '@/lib/ledger/selectors';
import { ActivityRow } from './ActivityRow';
import { ExpenseComposer } from './ExpenseComposer';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { PageHeader } from './PageHeader';
import { personName } from './people';
import { Sheet } from './Sheet';
import Link from 'next/link';

export function dayHeading(date: string, today: string): string {
  const diff = daysBetween(date, today);
  if (diff === 0) {
    return 'Today';
  }
  if (diff === 1) {
    return 'Yesterday';
  }
  return formatDate(date);
}

export function ActivityScreen() {
  const { state, household, members, allMembers, me, today, commit } = useLedger();
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState('');
  const [category, setCategory] = useState<'' | CategoryId>('');
  const [kind, setKind] = useState<'all' | 'expense' | 'settlement'>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const conflicts = useSyncExternalStore(subscribeConflicts, getConflicts, getServerConflicts);

  const feed = useMemo(
    () => (household ? activityFeed(state, household.id) : []),
    [state, household],
  );

  if (!household || !me) {
    return null;
  }
  const name = (id: string) => personName(allMembers, id, me.id);
  const q = query.trim().toLowerCase();

  const visible = feed.filter((item) => {
    if (kind !== 'all' && item.type !== kind) {
      return false;
    }
    if (item.type === 'expense') {
      const e = item.expense;
      if (category && e.categoryId !== category) {
        return false;
      }
      if (person && e.paidBy !== person && !e.shares.some((s) => s.memberId === person && s.paise > 0)) {
        return false;
      }
      return !q || `${e.note} ${CATEGORY_META[e.categoryId].label}`.toLowerCase().includes(q);
    }
    const s = item.settlement;
    if (category) {
      return false;
    }
    if (person && s.from !== person && s.to !== person) {
      return false;
    }
    return !q || `${name(s.from)} ${name(s.to)} paid settled`.toLowerCase().includes(q);
  });

  const groups: { date: string; items: ActivityItem[] }[] = [];
  for (const item of visible) {
    const last = groups[groups.length - 1];
    if (last && last.date === item.date) {
      last.items.push(item);
    } else {
      groups.push({ date: item.date, items: [item] });
    }
  }

  const opened = feed.find((i) => i.id === openId) ?? null;
  const deleted = recentlyDeleted(state, household.id, new Date().toISOString());
  const filtering = q !== '' || person !== '' || category !== '' || kind !== 'all';
  const close = () => {
    setOpenId(null);
    setEditing(false);
  };

  const removeItem = (item: ActivityItem) => {
    if (item.type === 'expense') {
      commit((s) => deleteExpense(s, item.id), `Deleted ${item.expense.note || 'expense'}.`);
    } else {
      commit((s) => deleteSettlement(s, item.id), 'Deleted that payment.');
    }
  };

  const removeOpened = () => {
    if (!opened) {
      return;
    }
    removeItem(opened);
    close();
  };

  return (
    <>
      <PageHeader title="Activity" eyebrow={household.name} />

      {conflicts.length > 0 && (
        <section aria-labelledby="notes-heading" className="card mb-4 border-owe/40 p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id="notes-heading" className="font-display text-lg font-semibold">
              Changed by a flatmate
            </h2>
            <button type="button" className="btn-text" onClick={clearConflicts}>
              Clear all
            </button>
          </div>
          <ul className="mt-1 divide-y divide-line">
            {conflicts.map((n) => (
              <li key={n.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm">{conflictText(n)}</span>
                <button
                  type="button"
                  className="tap shrink-0 rounded-full px-3 text-sm font-semibold text-accent-ink"
                  aria-label={`Dismiss note about ${n.label}`}
                  onClick={() => dismissConflict(n.id)}
                >
                  Got it
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {feed.length === 0 && deleted.length === 0 ? (
        <div className="card p-5">
          <p className="font-display text-lg font-semibold">Nothing here yet</p>
          <p className="mt-1 text-muted">
            Every expense and payment shows up here. Tap one to fix a typo or delete it. Deletes can always be undone.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/add" className="btn-primary">
              <Icon name="plus" size={18} /> Add an expense
            </Link>
            <Link href="/import" className="btn-quiet">
              <Icon name="upload" size={18} /> Import a bank statement
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            <label className="relative block">
              <span className="sr-only">Search notes</span>
              <Icon name="search" size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="search"
                className="field !pl-11"
                placeholder="Search notes"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div role="group" aria-label="Show" className="flex gap-2">
              {(
                [
                  ['all', 'All'],
                  ['expense', 'Expenses'],
                  ['settlement', 'Payments'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className="chip flex-1 justify-center"
                  aria-pressed={kind === id}
                  onClick={() => setKind(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="sr-only">Filter by person</span>
                <select className="field" value={person} onChange={(e) => setPerson(e.target.value)}>
                  <option value="">Everyone</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {name(m.id)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex-1">
                <span className="sr-only">Filter by category</span>
                <select
                  className="field"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as '' | CategoryId)}
                >
                  <option value="">All categories</option>
                  {CATEGORY_IDS.map((id) => (
                    <option key={id} value={id}>
                      {CATEGORY_META[id].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <p role="status" className="sr-only">
            {filtering ? `${visible.length} ${visible.length === 1 ? 'result' : 'results'}` : ''}
          </p>
          <div className="mt-4">
            {visible.length === 0 ? (
              <div className="card p-5 text-center">
                <p className="font-semibold">{filtering ? 'Nothing matches that.' : 'No activity yet.'}</p>
                {filtering && (
                  <button
                    type="button"
                    className="btn-quiet mt-3"
                    onClick={() => {
                      setQuery('');
                      setPerson('');
                      setCategory('');
                      setKind('all');
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              groups.map((g) => (
                <section key={g.date} aria-label={dayHeading(g.date, today)} className="mb-3">
                  <h2 className="mb-1 mt-3 text-sm font-bold uppercase tracking-wide text-muted">
                    {dayHeading(g.date, today)}
                  </h2>
                  <ul className="divide-y divide-line">
                    {g.items.map((item) => (
                      <li key={item.id}>
                        <ActivityRow
                          item={item}
                          members={allMembers}
                          meId={me.id}
                          onOpen={() => setOpenId(item.id)}
                          onDelete={() => removeItem(item)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </div>

          {deleted.length > 0 && (
            <details className="card mt-6 px-4">
              <summary className="tap flex cursor-pointer list-none items-center justify-between py-3 font-semibold">
                Recently deleted
                <span className="text-sm font-medium text-muted">{deleted.length} kept for 30 days</span>
              </summary>
              <ul className="divide-y divide-line pb-2">
                {deleted.map((d) => {
                  const e = d.type === 'expense' ? state.expenses.find((x) => x.id === d.id) : undefined;
                  const s = d.type === 'settlement' ? state.settlements.find((x) => x.id === d.id) : undefined;
                  const label = e
                    ? `${e.note || CATEGORY_META[e.categoryId].label} · ${formatMoney(e.amountPaise)}`
                    : s
                      ? `${name(s.from)} paid ${name(s.to)} · ${formatMoney(s.paise)}`
                      : 'Deleted item';
                  return (
                    <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0 truncate">{label}</span>
                      <button
                        type="button"
                        className="btn-text shrink-0"
                        aria-label={`Restore ${label}`}
                        onClick={() =>
                          commit(
                            (st) => (d.type === 'expense' ? restoreExpense(st, d.id) : restoreSettlement(st, d.id)),
                            'Restored.',
                          )
                        }
                      >
                        <Icon name="undo" size={16} /> Restore
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}

      <Sheet
        open={opened !== null}
        onClose={close}
        title={editing ? 'Edit expense' : opened?.type === 'settlement' ? 'Payment' : 'Expense'}
        tall={editing}
      >
        {opened && !editing && (
          <div className="space-y-5">
            {opened.type === 'expense' ? (
              <>
                <div>
                  <p className="font-display text-2xl font-semibold">
                    {opened.expense.note || CATEGORY_META[opened.expense.categoryId].label}
                  </p>
                  <p className="num mt-1 text-4xl font-semibold">{formatMoney(opened.expense.amountPaise)}</p>
                  <p className="mt-2 text-muted">
                    {name(opened.expense.paidBy)} paid on {formatDate(opened.expense.date)} ·{' '}
                    {CATEGORY_META[opened.expense.categoryId].label}
                  </p>
                </div>
                <ul className="divide-y divide-line rounded-2xl border border-line bg-surface px-4">
                  {opened.expense.shares.map((s) => (
                    <li key={s.memberId} className="flex justify-between py-3">
                      <span>{name(s.memberId)}</span>
                      <span className="num font-semibold">{formatMoney(s.paise)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-3">
                  <button type="button" className="btn-quiet flex-1" onClick={() => setEditing(true)}>
                    Edit
                  </button>
                  <button type="button" className="btn-quiet flex-1 !text-owe" onClick={removeOpened}>
                    <Icon name="trash" size={18} /> Delete
                  </button>
                </div>
              </>
            ) : (
              <>
                <div>
                  <p className="font-display text-2xl font-semibold">
                    {name(opened.settlement.from)} paid {name(opened.settlement.to)}
                  </p>
                  <p className="num mt-1 text-4xl font-semibold">{formatMoney(opened.settlement.paise)}</p>
                  <p className="mt-2 text-muted">on {formatDate(opened.settlement.date)}</p>
                </div>
                <button type="button" className="btn-quiet w-full !text-owe" onClick={removeOpened}>
                  <Icon name="trash" size={18} /> Delete payment
                </button>
              </>
            )}
          </div>
        )}
        {opened && editing && opened.type === 'expense' && (
          <ExpenseComposer expense={opened.expense} onDone={close} />
        )}
      </Sheet>
    </>
  );
}
