'use client';

import { useEffect } from 'react';

/** Registers the app-shell service worker in production only, so dev reloads are never stale. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Offline support is optional; the app works without it.
      });
    }
  }, []);
  return null;
}
