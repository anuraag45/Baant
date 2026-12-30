'use client';

import { useEffect, useRef, useState } from 'react';
import { inviteMessage, inviteWhatsappHref } from '@/lib/inviteMessage';
import { syncErrorMessage } from '@/lib/ledger/sync';
import { browserEngine } from '@/lib/ledger/syncBrowser';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { useSync } from './SyncProvider';

/** Settings: share the household with flatmates, or invite another one. Entirely optional. */
export function ShareSection() {
  const { household, me, notify } = useLedger();
  const { shared, status, waiting, syncNow } = useSync();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [confirmStop, setConfirmStop] = useState(false);

  const stopRef = useRef<HTMLButtonElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const askedStop = useRef(false);

  // Keep keyboard focus on the inline confirmation instead of letting it fall to the page.
  useEffect(() => {
    if (confirmStop) {
      askedStop.current = true;
      keepRef.current?.focus();
    } else if (askedStop.current) {
      askedStop.current = false;
      stopRef.current?.focus();
    }
  }, [confirmStop]);

  if (!household || !me) {
    return null;
  }

  const fullUrl = (url: string) => (url.startsWith('http') ? url : `${window.location.origin}${url}`);

  const share = async () => {
    setBusy(true);
    setError('');
    const result = await browserEngine().startSharing({
      householdId: household.id,
      name: household.name,
      memberId: me.id,
    });
    setBusy(false);
    if (result.ok) {
      setInviteUrl(fullUrl(result.data.inviteUrl));
      notify('Sharing is on. Send the link to your flatmates.');
    } else {
      setError(syncErrorMessage(result.reason));
    }
  };

  const invite = async () => {
    setBusy(true);
    setError('');
    const result = await browserEngine().newInvite(true);
    setBusy(false);
    if (result.ok) {
      setInviteUrl(fullUrl(result.data.inviteUrl));
    } else {
      setError(syncErrorMessage(result.reason));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      notify('Link copied.');
    } catch {
      notify('Could not copy. Press and hold the link to copy it.', 'error');
    }
  };

  return (
    <section className="mt-8" aria-label="Share with flatmates">
      <h2 className="font-display text-xl font-semibold">Share with flatmates</h2>
      <p className="mt-0.5 text-sm text-muted">
        {shared
          ? 'Everyone with the link sees the same ledger. Changes made offline go up when you are back online.'
          : 'Optional. Your ledger stays on this phone unless you share it. Needs internet only while sharing.'}
      </p>
      <div className="mt-3 space-y-3">
        {!shared ? (
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void share()}>
            <Icon name="users" size={18} /> {busy ? 'Setting up' : 'Share this household'}
          </button>
        ) : (
          <>
            <p className="text-sm font-semibold" role="status">
              {status === 'synced' && waiting === 0 && 'Up to date.'}
              {status === 'syncing' && 'Syncing now.'}
              {status === 'offline' && `Offline. ${waiting} ${waiting === 1 ? 'change is' : 'changes are'} waiting.`}
              {status === 'error' && 'Sync needs attention.'}
            </p>
            <div className="grid gap-2">
              <button type="button" className="btn-primary" disabled={busy} onClick={() => void invite()}>
                <Icon name="send" size={18} /> {busy ? 'Making a link' : 'Invite flatmate'}
              </button>
              <button type="button" className="btn-quiet" onClick={() => void syncNow()}>
                Sync now
              </button>
            </div>
          </>
        )}

        {inviteUrl && (
          <div className="card space-y-3 p-4">
            <p className="text-sm font-semibold">Invite link (works for 7 days)</p>
            <p className="break-all rounded-2xl bg-sunken px-3 py-2 text-sm" data-testid="invite-link">
              {inviteUrl}
            </p>
            <div className="grid gap-2">
              <a
                className="btn-primary"
                href={inviteWhatsappHref(household.name, inviteUrl)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="send" size={18} /> Send on WhatsApp
              </a>
              <button type="button" className="btn-quiet" onClick={() => void copy()}>
                Copy link
              </button>
            </div>
            <p className="text-sm text-muted">{inviteMessage(household.name, inviteUrl)}</p>
          </div>
        )}

        {shared && (
          <div>
            {confirmStop ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-quiet flex-1 !border-owe !text-owe"
                  onClick={() => {
                    setConfirmStop(false);
                    setInviteUrl('');
                    void browserEngine()
                      .stopSharing()
                      .then((told) =>
                        told
                          ? notify('Stopped sharing on this phone. Your ledger is still here.')
                          : notify(
                              'Stopped sharing on this phone, but the server could not be reached, so your name may still show as joined.',
                              'error',
                            ),
                      );
                  }}
                >
                  Yes, stop
                </button>
                <button
                  type="button"
                  className="btn-quiet flex-1"
                  ref={keepRef}
                  onClick={() => setConfirmStop(false)}
                >
                  Keep sharing
                </button>
              </div>
            ) : (
              <button type="button" className="btn-text" ref={stopRef} onClick={() => setConfirmStop(true)}>
                Stop sharing on this phone
              </button>
            )}
          </div>
        )}
        <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
          {error}
        </p>
      </div>
    </section>
  );
}
