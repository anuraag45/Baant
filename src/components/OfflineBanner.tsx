'use client';

import { useSyncExternalStore } from 'react';
import { Icon } from './Icon';

function subscribe(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

export function OfflineBanner() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  if (online) {
    return null;
  }
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 bg-sunken px-4 py-2 text-center text-sm font-medium text-ink"
    >
      <Icon name="wifiOff" size={18} />
      You are offline. Everything still saves on this phone.
    </div>
  );
}
