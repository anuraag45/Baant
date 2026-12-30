'use client';

import { useState } from 'react';
import { amountToPaise, paiseToAmountText } from '@/lib/amount';
import { formatMoney } from '@/lib/core/money';
import { addSettlement } from '@/lib/ledger/actions';
import type { SettlementMethod } from '@/lib/ledger/model';
import { useLedger } from './LedgerProvider';
import { Sheet } from './Sheet';

export type SettleTarget = {
  householdId: string;
  meId: string;
  otherId: string;
  otherName: string;
  /** Positive: they owe me. Negative: I owe them. */
  paise: number;
  viaUpi: boolean;
};

/** "Mark as settled" confirmation. Recording is one tap and can be undone from the toast. */
export function SettleSheet({ target, onClose }: { target: SettleTarget | null; onClose: () => void }) {
  return (
    <Sheet open={target !== null} onClose={onClose} title={target ? `Settle with ${target.otherName}` : 'Settle'}>
      {target ? <SettleForm key={target.otherId} target={target} onClose={onClose} /> : null}
    </Sheet>
  );
}

function SettleForm({ target, onClose }: { target: SettleTarget; onClose: () => void }) {
  const { commit, today } = useLedger();
  const owedToMe = target.paise > 0;
  const full = Math.abs(target.paise);
  const [amount, setAmount] = useState(paiseToAmountText(full));
  const [method, setMethod] = useState<SettlementMethod>(target.viaUpi ? 'upi' : 'cash');
  const [error, setError] = useState('');
  const paise = amountToPaise(amount);

  const confirm = () => {
    try {
      commit(
        (s) =>
          addSettlement(s, {
            householdId: target.householdId,
            from: owedToMe ? target.otherId : target.meId,
            to: owedToMe ? target.meId : target.otherId,
            paise,
            date: today,
            method,
          }).state,
        `Marked ${formatMoney(paise)} as settled with ${target.otherName}.`,
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record that.');
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-lg">
        {target.viaUpi && !owedToMe
          ? `Finished paying ${target.otherName} in your UPI app? Mark it here so the balance updates.`
          : owedToMe
            ? `Did ${target.otherName} pay you back?`
            : `Did you pay ${target.otherName}?`}
      </p>
      <label className="block">
        <span className="label">Amount in rupees</span>
        <input
          className="field num text-2xl font-semibold"
          inputMode="decimal"
          value={amount}
          data-autofocus
          onChange={(e) => {
            setError('');
            setAmount(e.target.value.replace(/[^\d.]/g, ''));
          }}
        />
      </label>
      <div role="group" aria-label="How it was paid" className="flex gap-2">
        {(
          [
            ['upi', 'UPI'],
            ['cash', 'Cash'],
            ['other', 'Other'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className="chip flex-1 justify-center" aria-pressed={method === id} onClick={() => setMethod(id)}>
            {label}
          </button>
        ))}
      </div>
      <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
        {error}
      </p>
      <button type="button" className="btn-primary w-full !py-4 text-lg disabled:opacity-50" disabled={paise === 0} onClick={confirm}>
        Mark as settled
      </button>
    </div>
  );
}
