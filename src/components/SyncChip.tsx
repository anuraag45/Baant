'use client';

import Link from 'next/link';
import { Icon } from './Icon';
import { useSync } from './SyncProvider';

/** Small status pill for the Home header. Shows nothing until the household is shared. */
export function SyncChip() {
  const { shared, status, waiting, syncNow, message, signedOut } = useSync();
  if (!shared) {
    return null;
  }
  const waitingText = waiting > 0 ? ` · ${waiting} waiting` : '';
  const base = 'tap inline-flex items-center gap-1.5 rounded-full border px-3 text-sm font-semibold';

  if (signedOut) {
    return (
      <Link href="/settings" className={`${base} border-owe bg-owe-soft text-owe`}>
        <Icon name="wifiOff" size={16} /> Signed out · Fix
      </Link>
    );
  }
  if (status === 'error') {
    return (
      <button
        type="button"
        onClick={() => void syncNow()}
        title={message}
        className={`${base} border-owe bg-owe-soft text-owe`}
        aria-label={`Sync error. ${message} Tap to retry.`}
      >
        <Icon name="undo" size={16} /> Sync error · Retry
      </button>
    );
  }
  const view =
    status === 'syncing'
      ? { icon: 'sparkle' as const, text: 'Syncing', tone: 'border-line bg-surface text-muted motion-safe:animate-pulse' }
      : status === 'offline'
        ? { icon: 'wifiOff' as const, text: `Offline${waitingText}`, tone: 'border-line bg-sunken text-ink' }
        : waiting > 0
          ? { icon: 'sparkle' as const, text: `Saving${waitingText}`, tone: 'border-line bg-surface text-muted' }
          : { icon: 'check' as const, text: 'Synced', tone: 'border-line bg-get-soft text-get' };
  return (
    <span role="status" className={`${base} ${view.tone}`}>
      <Icon name={view.icon} size={16} />
      {view.text}
    </span>
  );
}
