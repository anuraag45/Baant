'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { syncErrorMessage } from '@/lib/ledger/sync';
import { browserEngine } from '@/lib/ledger/syncBrowser';
import { getServerState, getState, subscribe } from '@/lib/ledger/store';
import type { PeekData } from '@/lib/server/handlers';

type View =
  | { kind: 'loading' }
  | { kind: 'problem'; message: string }
  | { kind: 'ready'; invite: PeekData };

const NEW_PERSON = '__new__';

/** Opened from an invite link: pick who you are, or add yourself, then land in the shared ledger. */
export function JoinScreen({ token }: { token: string }) {
  const router = useRouter();
  const local = useSyncExternalStore(subscribe, getState, getServerState);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [choice, setChoice] = useState('');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void browserEngine()
      .peek(token)
      .then((result) => {
        if (cancelled) {
          return;
        }
        if (result.ok) {
          setView({ kind: 'ready', invite: result.data });
          const free = result.data.members.filter((m) => !m.taken);
          setChoice(result.data.moveMemberId ?? (free.length === 1 ? free[0]!.id : ''));
        } else {
          setView({ kind: 'problem', message: syncErrorMessage(result.reason) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const own = local.households.find((h) => h.kind !== 'iou');
  const ownExpenses = own ? local.expenses.filter((e) => e.householdId === own.id && !e.deletedAt).length : 0;
  const typedName = newName.trim();
  const canJoin = choice === NEW_PERSON ? typedName.length > 0 : choice !== '';

  const join = async () => {
    setBusy(true);
    setError('');
    const result = await browserEngine().join(
      token,
      choice === NEW_PERSON ? { newMemberName: typedName } : { memberId: choice },
    );
    if (result.ok) {
      router.replace('/');
      return;
    }
    setBusy(false);
    setError(syncErrorMessage(result.reason));
  };

  return (
    <main className="mx-auto min-h-dvh max-w-[480px] px-5 pb-10 pt-[max(2rem,env(safe-area-inset-top))]">
      <p className="text-sm font-semibold text-muted">Baant</p>
      {view.kind === 'loading' && (
        <div role="status" aria-live="polite" className="mt-4 space-y-3">
          <h1 className="font-display text-[1.75rem] font-semibold">Opening your invite</h1>
          <div className="skeleton h-16" />
          <div className="skeleton h-16" />
        </div>
      )}

      {view.kind === 'problem' && (
        <div className="mt-4 space-y-4">
          <h1 className="font-display text-[1.75rem] font-semibold">This link did not work</h1>
          <p role="alert">{view.message}</p>
          <Link href="/" className="btn-quiet">
            Go to my ledger
          </Link>
        </div>
      )}

      {view.kind === 'ready' && view.invite.moveMemberId && (
        <form
          className="mt-4 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void join();
          }}
        >
          <h1 className="font-display text-[1.75rem] font-semibold leading-tight">
            Move to this phone
          </h1>
          <p>
            You are moving{' '}
            <strong>{view.invite.members.find((m) => m.id === view.invite.moveMemberId)?.name ?? 'this person'}</strong>{' '}
            into {view.invite.householdName} on this phone. The old phone is signed out when you tap the button. Nothing
            is lost, since everything is in the shared ledger.
          </p>
          {own && ownExpenses > 0 && (
            <p className="rounded-2xl bg-sunken p-3 text-sm">
              Joining swaps the household on this phone ({own.name}, {ownExpenses}{' '}
              {ownExpenses === 1 ? 'expense' : 'expenses'}) for {view.invite.householdName}. Friend IOUs stay.
            </p>
          )}
          <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
            {error}
          </p>
          <button type="submit" className="btn-primary w-full !py-4 text-lg" disabled={busy}>
            {busy ? 'Moving' : 'Move to this phone'}
          </button>
        </form>
      )}

      {view.kind === 'ready' && !view.invite.moveMemberId && (
        <form
          className="mt-4 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void join();
          }}
        >
          <h1 className="font-display text-[1.75rem] font-semibold leading-tight">
            Join {view.invite.householdName}
          </h1>
          <fieldset className="space-y-2">
            <legend className="label">Who are you?</legend>
            {view.invite.members.map((m) => (
              <label
                key={m.id}
                className={`card flex min-h-[52px] items-center gap-3 px-4 ${m.taken ? 'opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  type="radio"
                  name="who"
                  value={m.id}
                  disabled={m.taken}
                  checked={choice === m.id}
                  onChange={() => setChoice(m.id)}
                  className="h-5 w-5 accent-[var(--accent,#0f766e)]"
                />
                <span className="flex-1 font-semibold">{m.name}</span>
                {m.taken && <span className="text-sm text-muted">Already joined</span>}
              </label>
            ))}
            <label className="card flex min-h-[52px] cursor-pointer items-center gap-3 px-4">
              <input
                type="radio"
                name="who"
                value={NEW_PERSON}
                checked={choice === NEW_PERSON}
                onChange={() => setChoice(NEW_PERSON)}
                className="h-5 w-5 accent-[var(--accent,#0f766e)]"
              />
              <span className="flex-1 font-semibold">I am not on the list</span>
            </label>
          </fieldset>

          {choice === NEW_PERSON && (
            <label className="block">
              <span className="label">Your name</span>
              <input
                className="field"
                value={newName}
                maxLength={60}
                autoComplete="given-name"
                data-autofocus
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
          )}

          {own && ownExpenses > 0 && (
            <p className="rounded-2xl bg-sunken p-3 text-sm">
              Joining swaps the household on this phone ({own.name}, {ownExpenses}{' '}
              {ownExpenses === 1 ? 'expense' : 'expenses'}) for {view.invite.householdName}. Friend IOUs stay.
              Download a backup from Settings first if you want to keep it.
            </p>
          )}

          <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
            {error}
          </p>
          <button type="submit" className="btn-primary w-full !py-4 text-lg" disabled={!canJoin || busy}>
            {busy ? 'Joining' : `Join ${view.invite.householdName}`}
          </button>
        </form>
      )}
    </main>
  );
}
