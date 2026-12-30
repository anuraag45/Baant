'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  amountToPaise,
  displayAmount,
  keypadPress,
  paiseToAmountText,
  type KeypadKey,
} from '@/lib/amount';
import { CATEGORY_META } from '@/lib/categories';
import { categorize } from '@/lib/categorize';
import { formatMoney } from '@/lib/core/money';
import { splitByShares, splitEvenly } from '@/lib/core/splits';
import { addExpense, editExpense } from '@/lib/ledger/actions';
import { CATEGORY_IDS, type CategoryId, type Expense, type SplitSpec } from '@/lib/ledger/model';
import { resolveDraft } from '@/lib/ai/draft';
import type { ParsedDraft } from '@/lib/ai/types';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { PasteScan } from './PasteScan';
import { personName } from './people';

export const DRAFT_KEY = 'baant:add-draft';

type Mode = 'equal' | 'shares' | 'exact';

type Form = {
  amount: string;
  note: string;
  categoryId: CategoryId;
  categoryTouched: boolean;
  paidBy: string;
  splitIds: string[];
  mode: Mode;
  weights: Record<string, string>;
  exacts: Record<string, string>;
  date: string;
};

const KEYS: { key: KeypadKey; label: string; aria: string }[] = [
  ...(['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const).map((k) => ({ key: k, label: k, aria: k })),
  { key: '.', label: '.', aria: 'Decimal point' },
  { key: '0', label: '0', aria: '0' },
  { key: 'back', label: '', aria: 'Delete last digit' },
];

function readDraft(): Partial<Form> | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<Form>) : null;
  } catch {
    return null;
  }
}

/** Quick Add: keypad first, sensible defaults, one tap to save. Also used to edit an expense. */
export function ExpenseComposer({
  expense,
  onDone,
}: {
  expense?: Expense;
  onDone: () => void;
}) {
  const { household, members, me, today, commit } = useLedger();
  const meId = me?.id ?? '';
  const memberIds = useMemo(() => members.map((m) => m.id), [members]);

  const [form, setForm] = useState<Form>(() => {
    if (expense) {
      const ids = expense.shares.map((s) => s.memberId);
      const even = splitEvenly(expense.amountPaise, ids);
      const isEqual = even.every(
        (s) => expense.shares.find((x) => x.memberId === s.personId)?.paise === s.paise,
      );
      return {
        amount: paiseToAmountText(expense.amountPaise),
        note: expense.note,
        categoryId: expense.categoryId,
        categoryTouched: true,
        paidBy: expense.paidBy,
        splitIds: ids,
        mode: isEqual ? 'equal' : 'exact',
        weights: {},
        exacts: Object.fromEntries(expense.shares.map((s) => [s.memberId, paiseToAmountText(s.paise)])),
        date: expense.date,
      };
    }
    const draft = readDraft();
    const valid = (id: unknown): id is string => typeof id === 'string' && memberIds.includes(id);
    return {
      amount: typeof draft?.amount === 'string' ? draft.amount : '',
      note: typeof draft?.note === 'string' ? draft.note : '',
      categoryId: draft?.categoryId && CATEGORY_IDS.includes(draft.categoryId) ? draft.categoryId : 'other',
      categoryTouched: draft?.categoryTouched === true,
      paidBy: valid(draft?.paidBy) ? draft.paidBy : meId,
      splitIds:
        Array.isArray(draft?.splitIds) && draft.splitIds.filter(valid).length > 0
          ? draft.splitIds.filter(valid)
          : memberIds,
      mode: draft?.mode === 'shares' || draft?.mode === 'exact' ? draft.mode : 'equal',
      weights: draft?.weights ?? {},
      exacts: draft?.exacts ?? {},
      date: typeof draft?.date === 'string' ? draft.date : today,
    };
  });
  const [detailsOpen, setDetailsOpen] = useState(
    () => form.mode !== 'equal' || form.date !== today || Boolean(expense),
  );
  const [error, setError] = useState('');
  const [fromAi, setFromAi] = useState(false);
  const categoryRef = useRef<HTMLSelectElement>(null);

  const update = (change: Partial<Form>) => {
    setError('');
    setForm((f) => ({ ...f, ...change }));
  };

  // Keep the draft across reloads (new expenses only).
  useEffect(() => {
    if (expense) {
      return;
    }
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(form));
    } catch {
      // Drafts are best effort.
    }
  }, [form, expense]);

  const press = (key: string) => {
    setError('');
    setForm((f) => ({ ...f, amount: keypadPress(f.amount, key) }));
  };

  // Physical keyboard: digits, dot and backspace work when no field has focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (/^[0-9.]$/.test(event.key)) {
        press(event.key);
      } else if (event.key === 'Backspace') {
        press('back');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const paise = amountToPaise(form.amount);
  const suggestion = useMemo(() => categorize(form.note), [form.note]);
  const effectiveCategory: CategoryId =
    form.categoryTouched || suggestion.categoryId === 'other' || suggestion.confidence < 0.7
      ? form.categoryId
      : suggestion.categoryId;

  const name = (id: string) => personName(members, id, meId);

  const { split, preview, problem } = useMemo(() => {
    const none = { split: null as SplitSpec | null, preview: '', problem: '' };
    if (paise === 0) {
      return { ...none, preview: 'Type an amount to see everyone\u2019s share.' };
    }
    if (form.mode === 'equal') {
      const ids = memberIds.filter((id) => form.splitIds.includes(id));
      if (ids.length === 0) {
        return { ...none, problem: 'Pick at least one person to split with.' };
      }
      const shares = splitEvenly(paise, ids);
      const base = Math.min(...shares.map((s) => s.paise));
      const uneven = shares.some((s) => s.paise !== base);
      const text = `${formatMoney(paise)} / ${ids.length} = ${formatMoney(base)} each${
        uneven ? ', remainder paise handled' : ''
      }`;
      return { split: { mode: 'equal', memberIds: ids } as SplitSpec, preview: text, problem: '' };
    }
    if (form.mode === 'shares') {
      const weights = memberIds
        .map((id) => ({ memberId: id, weight: parseInt(form.weights[id] ?? '1', 10) || 0 }))
        .filter((w) => w.weight > 0);
      if (weights.length === 0) {
        return { ...none, problem: 'Give at least one person a share.' };
      }
      const result = splitByShares(
        paise,
        weights.map((w) => ({ personId: w.memberId, weight: w.weight })),
      );
      return {
        split: { mode: 'shares', weights } as SplitSpec,
        preview: result.map((s) => `${name(s.personId)} ${formatMoney(s.paise)}`).join(', '),
        problem: '',
      };
    }
    const entries = memberIds
      .map((id) => ({ memberId: id, paise: amountToPaise(form.exacts[id] ?? '') }))
      .filter((s) => s.paise > 0);
    const total = entries.reduce((sum, s) => sum + s.paise, 0);
    if (total !== paise) {
      const diff = paise - total;
      return {
        ...none,
        problem:
          diff > 0
            ? `${formatMoney(diff)} left to assign.`
            : `${formatMoney(-diff)} too much. Shares must add up to ${formatMoney(paise)}.`,
      };
    }
    return {
      split: { mode: 'exact', paise: entries } as SplitSpec,
      preview: entries.map((s) => `${name(s.memberId)} ${formatMoney(s.paise)}`).join(', '),
      problem: '',
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paise, form.mode, form.splitIds, form.weights, form.exacts, memberIds, members, meId]);

  const people = useMemo(() => members.map((m) => ({ id: m.id, name: m.name })), [members]);

  /** Fills the form from a parsed draft so the person can adjust it and save. */
  const editDraft = (draft: ParsedDraft) => {
    const r = resolveDraft(draft, people, meId, today);
    setFromAi(true);
    setError('');
    setForm((f) => ({
      ...f,
      amount: paiseToAmountText(r.amountPaise),
      note: r.note,
      categoryId: r.categoryId,
      categoryTouched: true,
      paidBy: r.paidBy,
      splitIds: r.splitIds,
      mode: 'equal',
      date: r.date,
    }));
    if (r.date !== today) {
      setDetailsOpen(true);
    }
  };

  /** One-tap confirm of a parsed draft. */
  const addDraft = (draft: ParsedDraft, last: boolean): boolean => {
    if (!household) {
      return false;
    }
    const r = resolveDraft(draft, people, meId, today);
    try {
      commit(
        (s) =>
          addExpense(s, {
            householdId: household.id,
            date: r.date,
            note: r.note,
            amountPaise: r.amountPaise,
            paidBy: r.paidBy,
            split: { mode: 'equal', memberIds: r.splitIds },
            categoryId: r.categoryId,
            source: 'ai',
          }).state,
        `Added ${formatMoney(r.amountPaise)} for ${r.note || CATEGORY_META[r.categoryId].label}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that.');
      return false;
    }
    if (last) {
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        // Nothing to clear.
      }
      onDone();
    }
    return true;
  };

  const toggleSplit = (id: string) =>
    update({
      splitIds: form.splitIds.includes(id) ? form.splitIds.filter((x) => x !== id) : [...form.splitIds, id],
    });

  const save = () => {
    if (!household || !split || paise === 0) {
      setError(problem || 'Type an amount first.');
      return;
    }
    const note = form.note.trim();
    const label = note || CATEGORY_META[effectiveCategory].label;
    try {
      if (expense) {
        commit(
          (s) =>
            editExpense(s, expense.id, {
              amountPaise: paise,
              note,
              paidBy: form.paidBy,
              categoryId: effectiveCategory,
              date: form.date,
              split,
            }),
          `Updated ${label}.`,
        );
      } else {
        commit(
          (s) =>
            addExpense(s, {
              householdId: household.id,
              date: form.date,
              note,
              amountPaise: paise,
              paidBy: form.paidBy,
              split,
              categoryId: effectiveCategory,
              source: fromAi ? 'ai' : 'manual',
            }).state,
          `Added ${formatMoney(paise)} for ${label}.`,
        );
        try {
          sessionStorage.removeItem(DRAFT_KEY);
        } catch {
          // Nothing to clear.
        }
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that.');
    }
  };

  const canSave = paise > 0 && split !== null;

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col gap-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-muted">{expense ? 'Edit amount' : 'How much?'}</p>
          {!expense && <PasteScan onEdit={editDraft} onAdd={addDraft} />}
        </div>
        <p className="num mt-1 flex items-baseline gap-2 font-display text-6xl font-semibold leading-none tracking-tight">
          <span className="sr-only">Amount in rupees:</span>
          <span aria-hidden="true" className="text-3xl text-accent-ink">
            ₹
          </span>
          <span data-testid="amount" className={paise === 0 ? 'text-muted/60' : ''}>
            {displayAmount(form.amount)}
          </span>
        </p>
        <p
          data-testid="share-preview"
          className={`mt-3 min-h-[3rem] rounded-2xl bg-sunken px-4 py-3 text-sm font-medium ${
            problem ? 'text-owe' : 'text-ink'
          }`}
        >
          {problem || preview}
        </p>
      <div role="group" aria-label="Number pad" className="mt-4 grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <button
            key={k.key}
            type="button"
            aria-label={k.aria}
            onClick={() => press(k.key)}
            className="num flex h-14 items-center justify-center rounded-2xl border border-line bg-surface text-2xl font-semibold transition-transform active:scale-95 active:bg-sunken"
          >
            {k.key === 'back' ? <Icon name="backspace" size={26} /> : k.label}
          </button>
        ))}
      </div>
      </div>

      <div className="space-y-4">
        <label className="block">
          <span className="label">What was it for?</span>
          <input
            className="field"
            value={form.note}
            placeholder="Blinkit, rent, chai..."
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => update({ note: e.target.value })}
          />
        </label>
        {effectiveCategory !== 'other' || form.categoryTouched ? (
          <button
            type="button"
            className="chip"
            onClick={() => {
              setDetailsOpen(true);
              setTimeout(() => categoryRef.current?.focus(), 0);
            }}
            aria-label={`Category: ${CATEGORY_META[effectiveCategory].label}. Tap to change.`}
          >
            <span aria-hidden="true">{CATEGORY_META[effectiveCategory].emoji}</span>
            {CATEGORY_META[effectiveCategory].label}
            <Icon name="chevron" size={14} />
          </button>
        ) : null}

        <div role="group" aria-labelledby="paid-by-label">
          <p id="paid-by-label" className="label">
            Paid by
          </p>
          <div className="flex flex-wrap gap-2">
            {members.map((m) => (
              <button
                key={m.id}
                type="button"
                className="chip"
                aria-pressed={form.paidBy === m.id}
                onClick={() => update({ paidBy: m.id })}
              >
                {name(m.id)}
              </button>
            ))}
          </div>
        </div>

        {form.mode === 'equal' && (
          <div role="group" aria-labelledby="split-label">
            <p id="split-label" className="label">
              Split with
            </p>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="chip"
                  aria-pressed={form.splitIds.includes(m.id)}
                  onClick={() => toggleSplit(m.id)}
                >
                  {name(m.id)}
                </button>
              ))}
            </div>
          </div>
        )}

        <details
          open={detailsOpen}
          onToggle={(e) => setDetailsOpen((e.currentTarget as HTMLDetailsElement).open)}
          className="card px-4"
        >
          <summary className="tap flex cursor-pointer list-none items-center justify-between py-3 font-semibold">
            Details
            <span className="text-sm font-medium text-muted">Unequal split, date, category</span>
          </summary>
          <div className="space-y-4 pb-4">
            <div role="group" aria-label="How to split" className="flex gap-2">
              {(
                [
                  ['equal', 'Equally'],
                  ['shares', 'By shares'],
                  ['exact', 'Exact amounts'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className="chip flex-1 justify-center"
                  aria-pressed={form.mode === mode}
                  onClick={() => update({ mode })}
                >
                  {label}
                </button>
              ))}
            </div>

            {form.mode !== 'equal' && (
              <div className="space-y-2">
                {members.map((m) => (
                  <label key={m.id} className="flex items-center justify-between gap-3">
                    <span className="font-medium">{name(m.id)}</span>
                    {form.mode === 'shares' ? (
                      <input
                        className="field num !w-24 text-right"
                        inputMode="numeric"
                        aria-label={`${name(m.id)} shares`}
                        value={form.weights[m.id] ?? '1'}
                        onChange={(e) =>
                          update({ weights: { ...form.weights, [m.id]: e.target.value.replace(/\D/g, '') } })
                        }
                      />
                    ) : (
                      <input
                        className="field num !w-32 text-right"
                        inputMode="decimal"
                        aria-label={`${name(m.id)} amount in rupees`}
                        placeholder="0"
                        value={form.exacts[m.id] ?? ''}
                        onChange={(e) =>
                          update({ exacts: { ...form.exacts, [m.id]: e.target.value.replace(/[^\d.]/g, '') } })
                        }
                      />
                    )}
                  </label>
                ))}
              </div>
            )}

            <label className="block">
              <span className="label">Date</span>
              <input
                type="date"
                className="field"
                value={form.date}
                max={today}
                onChange={(e) => e.target.value && update({ date: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="label">Category</span>
              <select
                ref={categoryRef}
                className="field"
                value={effectiveCategory}
                onChange={(e) =>
                  update({ categoryId: e.target.value as CategoryId, categoryTouched: true })
                }
              >
                {CATEGORY_IDS.map((id) => (
                  <option key={id} value={id}>
                    {CATEGORY_META[id].emoji} {CATEGORY_META[id].label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      </div>

      <div className="sticky bottom-0 -mx-5 mt-auto space-y-2 bg-canvas/95 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <p role="alert" className="min-h-5 text-center text-sm font-semibold text-owe">
          {error}
        </p>
        <button type="button" className="btn-primary w-full !py-4 text-lg disabled:opacity-50" disabled={!canSave} onClick={save}>
          {canSave
            ? `${expense ? 'Save changes' : 'Save'} ${formatMoney(paise)}`
            : paise > 0
              ? 'Fix the split'
              : 'Enter an amount'}
        </button>
      </div>
    </div>
  );
}
