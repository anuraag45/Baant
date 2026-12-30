'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  getServerSyncConfig,
  getSyncConfig,
  pendingCount,
  subscribeSyncConfig,
  syncErrorMessage,
  type SyncConfig,
  type SyncOutcome,
} from '@/lib/ledger/sync';
import { browserEngine } from '@/lib/ledger/syncBrowser';
import { useLedger } from './LedgerProvider';

export type SyncStatus = 'local' | 'synced' | 'syncing' | 'offline' | 'error';

export type SyncContextValue = {
  /** False when the household only lives on this phone. Everything works either way. */
  shared: boolean;
  status: SyncStatus;
  /** Changes on this phone not yet on the server. */
  waiting: number;
  message: string;
  config: SyncConfig | null;
  syncNow: () => Promise<void>;
};

const LOCAL_ONLY: SyncContextValue = {
  shared: false,
  status: 'local',
  waiting: 0,
  message: '',
  config: null,
  syncNow: async () => {},
};

export const SyncContext = createContext<SyncContextValue>(LOCAL_ONLY);

export function useSync(): SyncContextValue {
  return useContext(SyncContext);
}

const POLL_MS = 30_000;
const DEBOUNCE_MS = 1500;

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Optional background sync. Runs on open, on focus, when the connection returns, every 30 seconds
 * while the app is visible, and shortly after a local change. Without a share it does nothing.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { state, ready } = useLedger();
  const config = useSyncExternalStore(subscribeSyncConfig, getSyncConfig, getServerSyncConfig);
  const [phase, setPhase] = useState<'idle' | 'syncing' | 'offline' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [offlineNow, setOfflineNow] = useState(false);
  const running = useRef(false);
  const again = useRef(false);

  const syncNow = useCallback(async () => {
    if (!getSyncConfig()) {
      return;
    }
    if (running.current) {
      again.current = true;
      return;
    }
    if (isOffline()) {
      setOfflineNow(true);
      setPhase('offline');
      return;
    }
    running.current = true;
    setOfflineNow(false);
    setPhase('syncing');
    let outcome: SyncOutcome;
    try {
      outcome = await browserEngine().sync();
    } finally {
      running.current = false;
    }
    if (outcome.ok) {
      setPhase('idle');
      setMessage('');
    } else if (outcome.reason === 'offline') {
      setPhase('offline');
      setMessage(syncErrorMessage('offline'));
    } else if (outcome.reason !== 'not_shared') {
      setPhase('error');
      setMessage(syncErrorMessage(outcome.reason));
    }
    if (again.current) {
      again.current = false;
      void syncNow();
    }
  }, []);

  const shared = config !== null;
  const waiting = shared ? pendingCount(state, config) : 0;

  // Start, then poll while visible and react to focus and connection changes.
  useEffect(() => {
    if (!ready || !shared) {
      return;
    }
    void syncNow();
    const visibleSync = () => {
      if (document.visibilityState === 'visible') {
        void syncNow();
      }
    };
    const onOnline = () => {
      setOfflineNow(false);
      void syncNow();
    };
    const onOffline = () => setOfflineNow(true);
    const timer = setInterval(visibleSync, POLL_MS);
    document.addEventListener('visibilitychange', visibleSync);
    window.addEventListener('focus', visibleSync);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visibleSync);
      window.removeEventListener('focus', visibleSync);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [ready, shared, syncNow]);

  // Shortly after a local change, push it. The debounce batches quick edits into one request.
  useEffect(() => {
    if (!ready || !shared || waiting === 0) {
      return;
    }
    const timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [ready, shared, waiting, syncNow]);

  const value = useMemo<SyncContextValue>(() => {
    if (!shared) {
      return LOCAL_ONLY;
    }
    const status: SyncStatus =
      phase === 'syncing'
        ? 'syncing'
        : phase === 'error'
          ? 'error'
          : phase === 'offline' || offlineNow
            ? 'offline'
            : 'synced';
    return { shared, status, waiting, message, config, syncNow };
  }, [shared, phase, offlineNow, waiting, message, config, syncNow]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
