'use client';

import { useEffect, useState } from 'react';
import { amountToPaise } from '@/lib/amount';
import { categorize } from '@/lib/categorize';
import { localDate } from '@/lib/core/dates';
import { addExpense, addMember, createHousehold } from '@/lib/ledger/actions';
import { isValidUpi } from '@/lib/ledger/manage';
import { sampleState } from '@/lib/ledger/sample';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';

const DRAFT_KEY = 'baant:onboarding';

type Draft = {
  step: 1 | 2 | 3;
  household: string;
  myName: string;
  mates: { name: string; upi: string }[];
  amount: string;
  note: string;
};

const EMPTY: Draft = {
  step: 1,
  household: '',
  myName: '',
  mates: [
    { name: '', upi: '' },
    { name: '', upi: '' },
  ],
  amount: '',
  note: '',
};

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

const STEP_TITLES = ['Name your place', 'Who shares it?', 'Log the first one'];

/** Three short steps. Progress is saved so closing the app does not lose it. */
export function Onboarding() {
  const { apply, notify } = useLedger();
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // Draft is a convenience only.
    }
  }, [draft]);

  const patch = (change: Partial<Draft>) => {
    setError('');
    setDraft((d) => ({ ...d, ...change }));
  };

  const finish = (mode: 'normal' | 'skip') => {
    try {
      const today = localDate();
      apply((state) => {
        let next = state;
        const created = createHousehold(
          next,
          {
            name: mode === 'skip' ? draft.household.trim() || 'My flat' : draft.household,
            myName: draft.myName.trim() || 'Me',
          },
          {},
        );
        next = created.state;
        const memberIds: string[] = [created.me!.id];
        if (mode === 'normal') {
          for (const mate of draft.mates) {
            if (!mate.name.trim()) {
              continue;
            }
            if (mate.upi.trim() && !isValidUpi(mate.upi)) {
              throw new Error(`${mate.name.trim()}'s UPI ID should look like name@bank.`);
            }
            const added = addMember(next, {
              householdId: created.household.id,
              name: mate.name,
              upiId: mate.upi,
            });
            next = added.state;
            memberIds.push(added.member.id);
          }
          const paise = amountToPaise(draft.amount);
          if (paise > 0) {
            next = addExpense(next, {
              householdId: created.household.id,
              date: today,
              note: draft.note || 'First expense',
              amountPaise: paise,
              paidBy: created.me!.id,
              split: { mode: 'equal', memberIds: [] },
              categoryId: categorize(draft.note).categoryId,
            }).state;
          }
        }
        return next;
      });
      localStorage.removeItem(DRAFT_KEY);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
  };

  const trySample = () => {
    apply((state) => sampleState(state, localDate()));
    localStorage.removeItem(DRAFT_KEY);
    notify('Sample flat loaded. Erase it any time in Settings.');
  };

  const next = () => {
    if (draft.step === 1) {
      if (!draft.household.trim() || !draft.myName.trim()) {
        setError('Add a name for the place and for you.');
        return;
      }
      patch({ step: 2 });
    } else if (draft.step === 2) {
      if (!draft.mates.some((m) => m.name.trim())) {
        setError('Add at least one flatmate. You can add more later.');
        return;
      }
      patch({ step: 3 });
    } else {
      finish('normal');
    }
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-[480px] flex-col px-5 pb-8 pt-[max(2rem,env(safe-area-inset-top))]">
      <p className="font-display text-lg font-semibold text-accent-ink">Baant · बाँट</p>
      <ol className="mt-5 flex gap-2" aria-label="Setup progress">
        {STEP_TITLES.map((title, i) => (
          <li
            key={title}
            aria-current={draft.step === i + 1 ? 'step' : undefined}
            className={`h-1.5 flex-1 rounded-full ${draft.step >= i + 1 ? 'bg-accent' : 'bg-line'}`}
          >
            <span className="sr-only">
              Step {i + 1}: {title}
            </span>
          </li>
        ))}
      </ol>

      <main id="main" className="mt-8 flex-1">
        <p className="text-sm font-semibold text-muted">Step {draft.step} of 3</p>
        <h1 className="mt-1 font-display text-3xl font-semibold leading-tight">
          {STEP_TITLES[draft.step - 1]}
        </h1>

        {draft.step === 1 && (
          <div className="mt-6 space-y-4">
            <p className="text-muted">Shared rent, wifi, chai runs. We keep score so nobody has to.</p>
            <label className="block">
              <span className="label">What do you call your place?</span>
              <input
                className="field"
                value={draft.household}
                placeholder="Flat 4B"
                autoComplete="off"
                data-autofocus
                onChange={(e) => patch({ household: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="label">Your name</span>
              <input
                className="field"
                value={draft.myName}
                placeholder="Aman"
                autoComplete="given-name"
                onChange={(e) => patch({ myName: e.target.value })}
              />
            </label>
          </div>
        )}

        {draft.step === 2 && (
          <div className="mt-6 space-y-4">
            <p className="text-muted">Just first names. UPI ID is optional, it lets Settle open the right app.</p>
            {draft.mates.map((mate, i) => (
              <fieldset key={i} className="card space-y-3 p-4">
                <legend className="sr-only">Flatmate {i + 1}</legend>
                <label className="block">
                  <span className="label">Flatmate {i + 1}</span>
                  <input
                    className="field"
                    value={mate.name}
                    placeholder={i === 0 ? 'Riya' : 'Arjun'}
                    autoComplete="off"
                    onChange={(e) =>
                      patch({
                        mates: draft.mates.map((m, j) => (j === i ? { ...m, name: e.target.value } : m)),
                      })
                    }
                  />
                </label>
                <label className="block">
                  <span className="label">UPI ID (optional)</span>
                  <input
                    className="field"
                    value={mate.upi}
                    placeholder="riya@okhdfcbank"
                    autoComplete="off"
                    autoCapitalize="none"
                    inputMode="email"
                    onChange={(e) =>
                      patch({
                        mates: draft.mates.map((m, j) => (j === i ? { ...m, upi: e.target.value } : m)),
                      })
                    }
                  />
                </label>
              </fieldset>
            ))}
            <button
              type="button"
              className="btn-quiet w-full"
              onClick={() => patch({ mates: [...draft.mates, { name: '', upi: '' }] })}
            >
              <Icon name="plus" size={18} /> Add another flatmate
            </button>
          </div>
        )}

        {draft.step === 3 && (
          <div className="mt-6 space-y-4">
            <p className="text-muted">
              Paid for something lately? Log it now. It is split equally and you can edit it later.
            </p>
            <label className="block">
              <span className="label">Amount in rupees</span>
              <input
                className="field num text-2xl font-semibold"
                inputMode="decimal"
                value={draft.amount}
                placeholder="450"
                data-autofocus
                onChange={(e) => patch({ amount: e.target.value.replace(/[^\d.]/g, '') })}
              />
            </label>
            <label className="block">
              <span className="label">What was it for?</span>
              <input
                className="field"
                value={draft.note}
                placeholder="Blinkit groceries"
                onChange={(e) => patch({ note: e.target.value })}
              />
            </label>
          </div>
        )}

        <p role="alert" className="mt-4 min-h-6 text-sm font-semibold text-owe">
          {error}
        </p>
      </main>

      <div className="space-y-3">
        <div className="flex gap-3">
          {draft.step > 1 && (
            <button
              type="button"
              className="btn-quiet"
              onClick={() => patch({ step: (draft.step - 1) as 1 | 2 })}
            >
              Back
            </button>
          )}
          <button type="button" className="btn-primary flex-1" onClick={next}>
            {draft.step === 3 ? (amountToPaise(draft.amount) > 0 ? 'Save and finish' : 'Finish') : 'Next'}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-2">
          <button type="button" className="btn-text" onClick={trySample}>
            <Icon name="sparkle" size={16} /> Try with sample data
          </button>
          <button type="button" className="btn-text !text-muted" onClick={() => finish('skip')}>
            Skip for now
          </button>
        </div>
      </div>
    </div>
  );
}
