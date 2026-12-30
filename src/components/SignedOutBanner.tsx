'use client';

import Link from 'next/link';
import { Icon } from './Icon';
import { useSync } from './SyncProvider';

/** Shown on every screen when the server turned this phone away. Says what happened and how to rejoin. */
export function SignedOutBanner() {
  const { signedOut, message } = useSync();
  return (
    <div role="status" aria-live="polite">
      {signedOut && (
        <div className="flex items-start gap-2 bg-owe-soft px-4 py-3 text-sm font-medium text-owe">
          <Icon name="wifiOff" size={18} className="mt-0.5 shrink-0" />
          <p className="flex-1">
            {message}{' '}
            <Link href="/settings" className="font-bold underline">
              See how
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
