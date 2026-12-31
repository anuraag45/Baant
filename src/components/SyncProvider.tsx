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
  isSignedOut,
  pendingCount,
  subscribeSyncConfig,
  syncErrorMessage,
  SYNC_BLOCKED_MESSAGE,
  type SyncConfig,
  type SyncOutcome,
} from '@/lib/ledger/sync';
import { getConflicts, getServerConflicts, subscribeConflicts } from '@/lib/ledger/conflicts';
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
  /** True when the server no longer accepts this phone. The fix is a new invite link. */
  signedOut: boolean;
  config: SyncConfig | null;
  syncNow: () => Promise<void>;
};

const LOCAL_ONLY: SyncContextValue = {
  shared: false,
  status: 'local',
  waiting: 0,
  message: '',
  signedOut: false,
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
  const { state, ready, notify } = useLedger();
  const conflicts = useSyncExternalStore(subscribeConflicts, getConflicts, getServerConflicts);
  const seenConflicts = useRef<Set<string> | null>(null);
  const config = useSyncExternalStore(subscribeSyncConfig, getSyncConfig, getServerSyncConfig);
  const [phase, setPhase] = useState<'idle' | 'syncing' | 'offline' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [offlineNow, setOfflineNow] = useState(false);
  // The token the server turned away. A new invite brings a new token, which clears this.
  const [rejectedToken, setRejectedToken] = useState<string | null>(null);
  const rejected = useRef<string | null>(null);
  const running = useRef(false);
  const again = useRef(false);

  const sync = useCallback(async (retryBlocked = false) => {
    const current = getSyncConfig();
    if (!current || current.deviceToken === rejected.current || (current.syncBlocked && !retryBlocked)) {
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
      outcome = await browserEngine().sync(retryBlocked);
    } finally {
      running.current = false;
    }
    if (outcome.ok) {
      setPhase('idle');
      setMessage('');
    } else if (outcome.reason === 'not_shared') {
      setPhase('idle');
    } else if (isSignedOut(outcome.reason)) {
      rejected.current = current.deviceToken;
      setRejectedToken(current.deviceToken);
      setPhase('error');
      setMessage(syncErrorMessage(outcome.reason));
    } else if (outcome.reason === 'offline') {
      setPhase('offline');
      setMessage(syncErrorMessage('offline'));
    } else {
      setPhase('error');
      setMessage(syncErrorMessage(outcome.reason));
    }
    if (again.current) {
      again.current = false;
      void sync();
    }
  }, []);

  const shared = config !== null;
  // A new device token (after joining again) restarts syncing right away.
  const deviceToken = config?.deviceToken;
  const waiting = shared ? pendingCount(state, config) : 0;

  // A gentle heads-up when a flatmate's newer edit replaced one of mine. Details live in Activity.
  useEffect(() => {
    if (!ready) {
      return;
    }
    const seen = seenConflicts.current;
    seenConflicts.current = new Set(conflicts.map((n) => `${n.id}@${n.at}`));
    if (seen === null) {
      return;
    }
    const fresh = conflicts.filter((n) => !seen.has(`${n.id}@${n.at}`));
    if (fresh.length > 0) {
      notify(
        fresh.length === 1
          ? 'A flatmate changed something you edited. See Activity.'
          : `A flatmate changed ${fresh.length} things you edited. See Activity.`,
      );
    }
  }, [conflicts, ready, notify]);

  // Start, then poll while visible and react to focus and connection changes.
  useEffect(() => {
    if (!ready || !shared) {
      return;
    }
    void sync();
    const visibleSync = () => {
      if (document.visibilityState === 'visible') {
        void sync();
      }
    };
    const onOnline = () => {
      setOfflineNow(false);
      void sync();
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
  }, [ready, shared, deviceToken, sync]);

  // Shortly after a local change, push it. The debounce batches quick edits into one request.
  useEffect(() => {
    if (!ready || !shared || waiting === 0) {
      return;
    }
    const timer = setTimeout(() => void sync(), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [ready, shared, waiting, sync]);

  const syncNow = useCallback(() => sync(true), [sync]);

  const value = useMemo<SyncContextValue>(() => {
    if (!shared) {
      return LOCAL_ONLY;
    }
    const status: SyncStatus =
      phase === 'syncing'
        ? 'syncing'
        : phase === 'error' || config.syncBlocked
          ? 'error'
          : phase === 'offline' || offlineNow
            ? 'offline'
            : 'synced';
    const signedOut = config !== null && config.deviceToken === rejectedToken;
    return {
      shared,
      status,
      waiting,
      message: config.syncBlocked && !signedOut ? SYNC_BLOCKED_MESSAGE : message,
      signedOut,
      config,
      syncNow,
    };
  }, [shared, phase, offlineNow, waiting, message, config, syncNow, rejectedToken]);

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
