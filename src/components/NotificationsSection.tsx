'use client';

import { useCallback, useEffect, useState } from 'react';
import { disablePush, enablePush, getPushPrefs, readPushState, updatePushPrefs, type PushPrefs, type PushState } from '@/lib/push/client';
import { useSync } from './SyncProvider';

/** Plain words for every state, so nobody is left guessing why the switch does not work. */
export const NOTIFICATION_COPY: Record<PushState, string> = {
  'not-shared': 'Notifications need a shared household. Share it with your flatmates above, then come back.',
  'ios-install':
    'On iPhone, add Baant to your Home Screen first: tap Share, then Add to Home Screen. Open Baant from there and turn this on.',
  unsupported: 'This browser cannot show notifications. Due soon and settle-up reminders still show inside the app.',
  unavailable: 'Notifications are not set up on this server yet. Due soon and settle-up reminders still show inside the app.',
  denied: 'Notifications are blocked for Baant. Allow them in your browser or phone settings, then come back here.',
  off: 'Get a ping when a flatmate adds an expense or a payment, and before a bill is due.',
  on: 'On for this phone. Pick what you want to hear about.',
};

const TYPES: { key: 'expenses' | 'settlements' | 'bills' | 'owed' | 'amounts'; label: string; hint: string }[] = [
  { key: 'expenses', label: 'New expenses', hint: 'A flatmate adds something you share' },
  { key: 'settlements', label: 'Payments', hint: 'Someone marks a payment to or from you' },
  { key: 'bills', label: 'Bills due soon', hint: 'Two days before, once' },
  { key: 'owed', label: 'Money you owe', hint: 'After a week unpaid, at most weekly' },
  { key: 'amounts', label: 'Show amounts', hint: 'Off keeps rupees off your lock screen' },
];

export function NotificationsSection() {
  const { shared } = useSync();
  const [state, setState] = useState<PushState | null>(null);
  const [prefs, setPrefs] = useState<PushPrefs>(() => getPushPrefs());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    setState(await readPushState());
  }, []);

  useEffect(() => {
    // Fetches the permission, subscription and server status once the screen opens.
    void refresh();
  }, [refresh, shared]);

  const toggle = async () => {
    setBusy(true);
    setMessage('');
    try {
      if (state === 'on') {
        await disablePush();
      } else {
        const result = await enablePush();
        if (!result.ok) {
          setMessage(
            result.reason === 'denied'
              ? ''
              : result.reason === 'dismissed'
                ? 'No problem. Turn it on whenever you like.'
                : result.reason === 'unavailable'
                  ? ''
                  : 'Could not turn notifications on. Check your connection and try again.',
          );
        }
      }
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const change = async (next: Partial<PushPrefs>) => {
    setPrefs((p) => ({ ...p, ...next }));
    setPrefs(await updatePushPrefs(next));
  };

  const canToggle = state === 'off' || state === 'on';

  return (
    <section className="mt-8" aria-label="Notifications">
      <h2 className="font-display text-xl font-semibold">Notifications</h2>
      <div className="mt-3">
        {state === null ? (
          <p className="text-sm text-muted">Checking this phone…</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <span id="notif-label" className="font-semibold">
                Notify me
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={state === 'on'}
                aria-labelledby="notif-label"
                aria-describedby="notif-status"
                disabled={!canToggle || busy}
                className="chip min-h-11 min-w-[4.5rem] justify-center disabled:opacity-40"
                onClick={() => void toggle()}
              >
                {state === 'on' ? 'On' : 'Off'}
              </button>
            </div>
            <p id="notif-status" role="status" aria-live="polite" className="mt-1 text-sm text-muted">
              {NOTIFICATION_COPY[state]}
            </p>
            <p role="alert" className="min-h-5 text-sm font-semibold text-owe">
              {message}
            </p>
            {state === 'on' && (
              <>
                <ul className="mt-2 divide-y divide-line">
                  {TYPES.map((t) => (
                    <li key={t.key}>
                      <label className="tap flex items-center justify-between gap-3 py-3">
                        <span>
                          <span className="block font-semibold">{t.label}</span>
                          <span className="block text-sm text-muted">{t.hint}</span>
                        </span>
                        <input
                          type="checkbox"
                          className="h-6 w-6 shrink-0 accent-[var(--accent,currentColor)]"
                          checked={prefs[t.key]}
                          onChange={(e) => void change({ [t.key]: e.target.checked })}
                        />
                      </label>
                    </li>
                  ))}
                </ul>
                <p className="label mt-3">Notification language</p>
                <div role="group" aria-label="Notification language" className="flex gap-2">
                  {(
                    [
                      ['english', 'English'],
                      ['hinglish', 'Hinglish'],
                    ] as const
                  ).map(([id, label]) => (
                    <button key={id} type="button" className="chip flex-1 justify-center" aria-pressed={prefs.lang === id} onClick={() => void change({ lang: id })}>
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
