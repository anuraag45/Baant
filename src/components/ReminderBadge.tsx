'use client';

import { useEffect } from 'react';
import { owesSinceDays } from '@/lib/core/reminders';
import { dueSoon, netBalances } from '@/lib/ledger/selectors';
import { pushWasEnabled } from '@/lib/push/client';
import { useLedger } from './LedgerProvider';

type BadgeNavigator = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/**
 * Fallback for phones without push: puts the number of bills due within 2 days (plus one if you
 * have owed money for a week) on the installed app icon. Does nothing where badges are not
 * supported, and stays out of the way once notifications are on.
 */
export function ReminderBadge() {
  const { state, household, me, today } = useLedger();
  const count = (() => {
    if (!household || !me) {
      return 0;
    }
    const bills = dueSoon(state, household.id, today, 2).length;
    const owes = (netBalances(state, household.id)[me.id] ?? 0) <= -100 && (owesSinceDays(state, me.id, today) ?? 0) >= 7 ? 1 : 0;
    return bills + owes;
  })();

  useEffect(() => {
    const nav = navigator as BadgeNavigator;
    if (typeof nav.setAppBadge !== 'function') {
      return;
    }
    const show = count > 0 && !pushWasEnabled();
    void (show ? nav.setAppBadge(count) : nav.clearAppBadge?.())?.catch?.(() => undefined);
  }, [count]);

  return null;
}
