'use client';

import { useEffect, useRef, useState } from 'react';
import { inviteMessage, inviteWhatsappHref } from '@/lib/inviteMessage';
import { daysBetween } from '@/lib/core/dates';
import { syncErrorMessage } from '@/lib/ledger/sync';
import type { DeviceView } from '@/lib/server/handlers';
import { browserEngine } from '@/lib/ledger/syncBrowser';
import { Icon } from './Icon';
import { useLedger } from './LedgerProvider';
import { useSync } from './SyncProvider';

/** Settings: share the household with flatmates, or invite another one. Entirely optional. */
/** "today", "yesterday" or "3 days ago", from an ISO timestamp. */
export function lastUsed(iso: string | null, nowIso: string): string {
  if (!iso) {
    return 'Not used yet';
  }
  const days = daysBetween(iso.slice(0, 10), nowIso.slice(0, 10));
  return days <= 0 ? 'Used today' : days === 1 ? 'Used yesterday' : `Used ${days} days ago`;
}

export function ShareSection() {
  const { household, me, allMembers, notify } = useLedger();
  const { shared, status, waiting, message, signedOut, syncNow } = useSync();
  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [inviteNote, setInviteNote] = useState('Invite link (works for 7 days)');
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

  const loadDevices = async () => {
    setDevicesError('');
    const result = await browserEngine().listDevices();
    if (result.ok) {
      setDevices(result.data.devices);
    } else {
      setDevicesError(syncErrorMessage(result.reason));
    }
  };

  const memberName = (id: string | null) => allMembers.find((m) => m.id === id)?.name ?? 'Someone';

  const signOut = async (device: DeviceView) => {
    setError('');
    const result = await browserEngine().removeDevice(device.id);
    if (result.ok || result.reason === 'not_found') {
      notify(`Signed out ${memberName(device.memberId)}'s phone. They can rejoin with a new invite.`);
      await loadDevices();
    } else {
      setError(syncErrorMessage(result.reason));
    }
  };

  const moveToNewPhone = async (device: DeviceView) => {
    if (!device.memberId) {
      return;
    }
    setBusy(true);
    setError('');
    const result = await browserEngine().moveInvite(device.memberId);
    setBusy(false);
    if (result.ok) {
      setInviteUrl(fullUrl(result.data.inviteUrl));
      setInviteNote(
        `One-time link for your new phone. Opening it signs out the old phone. Works once, for 7 days.`,
      );
    } else {
      setError(syncErrorMessage(result.reason));
    }
  };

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
      setInviteNote('Invite link (works for 7 days)');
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
            {status === 'error' && !signedOut && message && <p role="alert" className="text-sm text-owe">{message}</p>}
            {signedOut && (
              <div className="card space-y-2 border-owe p-4">
                <p className="font-semibold text-owe">Sign in again with a new invite</p>
                <p className="text-sm">{message}</p>
                <p className="text-sm text-muted">
                  Ask a flatmate to tap Invite flatmate in Settings, open their link on this phone and pick your own name. Your old spot is free.
                </p>
              </div>
            )}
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

        {shared && !signedOut && (
          <details
            className="card px-4"
            onToggle={(event) => {
              if (event.currentTarget.open) {
                void loadDevices();
              }
            }}
          >
            <summary className="tap flex cursor-pointer list-none items-center justify-between py-3 font-semibold">
              Phones signed in
              <Icon name="chevron" size={16} />
            </summary>
            <div aria-live="polite" className="pb-3">
              {devices === null && !devicesError && <p className="text-sm text-muted">Loading.</p>}
              {devicesError && (
                <p role="alert" className="text-sm font-semibold text-owe">
                  {devicesError}
                </p>
              )}
              <ul className="divide-y divide-line">
                {(devices ?? []).map((device) => (
                  <li key={device.id} className="py-2">
                    <p className="font-semibold">
                      {memberName(device.memberId)}
                      {device.isYou ? ' (this phone)' : ''}
                    </p>
                    <p className="text-sm text-muted">
                      {[device.label, lastUsed(device.lastSeenAt, new Date().toISOString())].filter(Boolean).join(' · ')}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {device.memberId && device.isYou && (
                        <button
                          type="button"
                          className="btn-quiet"
                          disabled={busy}
                          aria-label="Move me to a new phone"
                          onClick={() => void moveToNewPhone(device)}
                        >
                          Move to new phone
                        </button>
                      )}
                      {!device.isYou && (
                        <button
                          type="button"
                          className="btn-quiet !text-owe"
                          aria-label={`Sign out ${memberName(device.memberId)}'s phone`}
                          onClick={() => void signOut(device)}
                        >
                          Sign out
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        )}

        {inviteUrl && (
          <div className="card space-y-3 p-4">
            <p className="text-sm font-semibold">{inviteNote}</p>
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
