'use client';

import { useState } from 'react';
import { amountToPaise, paiseToAmountText } from '@/lib/amount';
import { CATEGORY_META } from '@/lib/categories';
import { formatMoney } from '@/lib/core/money';
import { CATEGORY_IDS, type CategoryId, type Recurring, type SplitSpec } from '@/lib/ledger/model';
import { deleteRecurring, markRecurringPaid, updateRecurring } from '@/lib/ledger/manage';
import { addRecurring, generateDueExpenses } from '@/lib/ledger/recurring';
import { daysBetween } from '@/lib/core/dates';
import { dueText } from './HomeScreen';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { PageHeader } from './PageHeader';
import { personName } from './people';
import { Sheet } from './Sheet';

const PRESETS: { name: string; categoryId: CategoryId }[] = [
  { name: 'Rent', categoryId: 'rent' },
  { name: 'Wifi', categoryId: 'internet' },
  { name: 'Electricity', categoryId: 'utilities' },
  { name: 'Maid', categoryId: 'househelp' },
  { name: 'Milk', categoryId: 'groceries' },
  { name: 'Gas cylinder', categoryId: 'utilities' },
];

type Editing = { bill: Recurring | null; preset?: { name: string; categoryId: CategoryId } };

export function BillsScreen() {
  const { state, household, allMembers, me, today, commit } = useLedger();
  const [editing, setEditing] = useState<Editing | null>(null);
  if (!household || !me) {
    return null;
  }
  const bills = state.recurring
    .filter((r) => r.householdId === household.id && !r.deletedAt)
    .sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader
        title="Bills"
        eyebrow="Repeats on its own"
        actions={
          <button type="button" className="btn-primary !px-4 !py-2 text-sm" onClick={() => setEditing({ bill: null })}>
            <Icon name="plus" size={18} /> New bill
          </button>
        }
      />

      {bills.length === 0 ? (
        <div className="card p-5">
          <p className="font-display text-xl font-semibold">Set it once, never chase it</p>
          <p className="mt-1 text-muted">
            Rent, wifi and the maid get split automatically on the due date. Pick one to start.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.name} type="button" className="chip" onClick={() => setEditing({ bill: null, preset: p })}>
                <span aria-hidden="true">{CATEGORY_META[p.categoryId].emoji}</span> {p.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="space-y-3">
          {bills.map((bill) => {
            const days = daysBetween(today, bill.nextDue);
            return (
              <li key={bill.id} className="card p-4">
                <button
                  type="button"
                  className="tap flex w-full items-center gap-3 text-left"
                  onClick={() => setEditing({ bill })}
                  aria-label={`Edit ${bill.name}`}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sunken text-xl" aria-hidden="true">
                    {CATEGORY_META[bill.categoryId].emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{bill.name}</span>
                    <span className={`block text-sm font-semibold ${days < 0 ? 'text-owe' : 'text-muted'}`}>
                      {dueText(days)} · {bill.interval === 'yearly' ? 'yearly' : `monthly on the ${bill.anchorDay}${ordinal(bill.anchorDay)}`}
                    </span>
                  </span>
                  <span className="num font-semibold">{formatMoney(bill.amountPaise)}</span>
                </button>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
                  <p className="text-sm text-muted">
                    {personName(allMembers, bill.paidBy, me.id)} pays ·{' '}
                    {bill.split.mode === 'equal' ? 'split equally' : 'custom split'}
                  </p>
                  <button
                    type="button"
                    className="btn-text"
                    aria-label={`Mark ${bill.name} paid`}
                    onClick={() =>
                      commit((s) => markRecurringPaid(s, bill.id), `${bill.name} marked paid for this month.`)
                    }
                  >
                    <Icon name="check" size={16} /> Mark paid
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.bill ? `Edit ${editing.bill.name}` : 'New bill'}
      >
        {editing && (
          <BillForm
            key={editing.bill?.id ?? editing.preset?.name ?? 'new'}
            editing={editing}
            onClose={() => setEditing(null)}
          />
        )}
      </Sheet>
    </>
  );
}

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) {
    return 'th';
  }
  return ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
}

function BillForm({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const { household, members, me, today, commit } = useLedger();
  const bill = editing.bill;
  const [name, setName] = useState(bill?.name ?? editing.preset?.name ?? '');
  const [amount, setAmount] = useState(bill ? paiseToAmountText(bill.amountPaise) : '');
  const [due, setDue] = useState(bill?.nextDue ?? today);
  const [paidBy, setPaidBy] = useState(bill?.paidBy ?? me?.id ?? '');
  const [categoryId, setCategoryId] = useState<CategoryId>(bill?.categoryId ?? editing.preset?.categoryId ?? 'other');
  const [yearly, setYearly] = useState(bill?.interval === 'yearly');
  const [custom, setCustom] = useState(bill?.split.mode === 'shares');
  const [weights, setWeights] = useState<Record<string, string>>(() => {
    if (bill?.split.mode === 'shares') {
      return Object.fromEntries(bill.split.weights.map((w) => [w.memberId, String(w.weight)]));
    }
    return {};
  });
  const [error, setError] = useState('');
  const paise = amountToPaise(amount);

  const save = () => {
    if (!household) {
      return;
    }
    try {
      const split: SplitSpec = custom
        ? {
            mode: 'shares',
            weights: members
              .map((m) => ({ memberId: m.id, weight: parseInt(weights[m.id] ?? '1', 10) || 0 }))
              .filter((w) => w.weight > 0),
          }
        : { mode: 'equal', memberIds: [] };
      if (bill) {
        commit(
          (s) =>
            generateDueExpenses(
              updateRecurring(s, bill.id, { name, amountPaise: paise, nextDue: due, paidBy, split, categoryId }),
              today,
            ).state,
          `Updated ${name.trim()}.`,
        );
      } else {
        commit(
          (s) =>
            generateDueExpenses(
              addRecurring(s, {
                householdId: household.id,
                name,
                amountPaise: paise,
                firstDue: due,
                interval: yearly ? 'yearly' : 'monthly',
                paidBy,
                split,
                categoryId,
              }).state,
              today,
            ).state,
          `${name.trim()} will repeat ${yearly ? 'every year' : 'every month'}.`,
        );
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that bill.');
    }
  };

  return (
    <div className="space-y-4">
      <label className="block">
        <span className="label">Bill name</span>
        <input
          className="field"
          value={name}
          data-autofocus
          placeholder="Rent"
          onChange={(e) => {
            setError('');
            setName(e.target.value);
          }}
        />
      </label>
      <label className="block">
        <span className="label">Amount in rupees</span>
        <input
          className="field num"
          inputMode="decimal"
          value={amount}
          placeholder="32000"
          onChange={(e) => {
            setError('');
            setAmount(e.target.value.replace(/[^\d.]/g, ''));
          }}
        />
      </label>
      <label className="block">
        <span className="label">{bill ? 'Next due date' : 'First due date'}</span>
        <input type="date" className="field" value={due} onChange={(e) => e.target.value && setDue(e.target.value)} />
      </label>
      {!bill && (
        <div role="group" aria-label="Repeats" className="flex gap-2">
          <button type="button" className="chip flex-1 justify-center" aria-pressed={!yearly} onClick={() => setYearly(false)}>
            Every month
          </button>
          <button type="button" className="chip flex-1 justify-center" aria-pressed={yearly} onClick={() => setYearly(true)}>
            Every year
          </button>
        </div>
      )}
      <div role="group" aria-labelledby="bill-paid-by">
        <p id="bill-paid-by" className="label">
          Paid by
        </p>
        <div className="flex flex-wrap gap-2">
          {members.map((m) => (
            <button key={m.id} type="button" className="chip" aria-pressed={paidBy === m.id} onClick={() => setPaidBy(m.id)}>
              {personName(members, m.id, me?.id)}
            </button>
          ))}
        </div>
      </div>
      <div role="group" aria-label="How to split" className="flex gap-2">
        <button type="button" className="chip flex-1 justify-center" aria-pressed={!custom} onClick={() => setCustom(false)}>
          Split equally
        </button>
        <button type="button" className="chip flex-1 justify-center" aria-pressed={custom} onClick={() => setCustom(true)}>
          Unequal shares
        </button>
      </div>
      {custom && (
        <div className="space-y-2">
          <p className="text-sm text-muted">Use whole numbers. A bigger room can pay 3 while others pay 2.</p>
          {members.map((m) => (
            <label key={m.id} className="flex items-center justify-between gap-3">
              <span className="font-medium">{personName(members, m.id, me?.id)}</span>
              <input
                className="field num !w-24 text-right"
                inputMode="numeric"
                aria-label={`${personName(members, m.id, me?.id)} shares`}
                value={weights[m.id] ?? '1'}
                onChange={(e) => setWeights({ ...weights, [m.id]: e.target.value.replace(/\D/g, '') })}
              />
            </label>
          ))}
        </div>
      )}
      <label className="block">
        <span className="label">Category</span>
        <select className="field" value={categoryId} onChange={(e) => setCategoryId(e.target.value as CategoryId)}>
          {CATEGORY_IDS.map((id) => (
            <option key={id} value={id}>
              {CATEGORY_META[id].emoji} {CATEGORY_META[id].label}
            </option>
          ))}
        </select>
      </label>
      <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
        {error}
      </p>
      <button type="button" className="btn-primary w-full !py-4 text-lg disabled:opacity-50" disabled={paise === 0 || !name.trim()} onClick={save}>
        {bill ? 'Save bill' : 'Add bill'}
      </button>
      {bill && (
        <button
          type="button"
          className="btn-quiet w-full !text-owe"
          onClick={() => {
            commit((s) => deleteRecurring(s, bill.id), `Removed ${bill.name}.`);
            onClose();
          }}
        >
          <Icon name="trash" size={18} /> Stop this bill
        </button>
      )}
    </div>
  );
}
