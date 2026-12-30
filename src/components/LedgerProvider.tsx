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
import { localDate } from '@/lib/core/dates';
import { purgeDeleted } from '@/lib/ledger/actions';
import type { Household, LedgerState, Member } from '@/lib/ledger/model';
import { generateDueExpenses } from '@/lib/ledger/recurring';
import {
  getSaveFailed,
  getServerState,
  getState,
  requestPersistentStorage,
  subscribe,
  updateState,
  updateUndoable,
} from '@/lib/ledger/store';

export const UNDO_MS = 6000;

type ToastState = { id: number; message: string; undo?: () => void; tone?: 'info' | 'error' };

export type LedgerContextValue = {
  state: LedgerState;
  /** False during server render and hydration, true once the local store can be read. */
  ready: boolean;
  /** The household the app is about (friend IOUs live in separate private households). */
  household: Household | null;
  /** People currently in the household. Use for pickers and splits. */
  members: Member[];
  /** Everyone ever in the household, including removed people. Use to name people in past records. */
  allMembers: Member[];
  me: Member | null;
  today: string;
  saveFailed: boolean;
  /** Applies a change and shows a toast with Undo for 6 seconds. Throws if the change is invalid. */
  commit: (change: (state: LedgerState) => LedgerState, message: string) => void;
  /** Applies a change with no toast. Throws if the change is invalid. */
  apply: (change: (state: LedgerState) => LedgerState) => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
  toast: ToastState | null;
  dismissToast: () => void;
};

const LedgerContext = createContext<LedgerContextValue | null>(null);

const noopSubscribe = () => () => {};

export function useLedger(): LedgerContextValue {
  const value = useContext(LedgerContext);
  if (!value) {
    throw new Error('useLedger must be used inside LedgerProvider.');
  }
  return value;
}

export function LedgerProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribe, getState, getServerState);
  const ready = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const saveFailed = useSyncExternalStore(subscribe, getSaveFailed, () => false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const counter = useRef(0);
  const today = ready ? localDate() : '';

  const dismissToast = useCallback(() => {
    clearTimeout(timer.current);
    setToast(null);
  }, []);

  const show = useCallback((next: Omit<ToastState, 'id'>, ms: number) => {
    clearTimeout(timer.current);
    counter.current += 1;
    setToast({ ...next, id: counter.current });
    timer.current = setTimeout(() => setToast(null), ms);
  }, []);

  const notify = useCallback(
    (message: string, tone: 'info' | 'error' = 'info') => show({ message, tone }, 4000),
    [show],
  );

  const commit = useCallback(
    (change: (s: LedgerState) => LedgerState, message: string) => {
      const restore = updateUndoable(change);
      show(
        {
          message,
          undo: () => {
            restore();
            show({ message: 'Undone.' }, 2500);
          },
        },
        UNDO_MS,
      );
    },
    [show],
  );

  const apply = useCallback((change: (s: LedgerState) => LedgerState) => updateState(change), []);

  // Once per load: create bills that came due while the app was closed, and purge old deletions.
  useEffect(() => {
    if (!ready) {
      return;
    }
    const nowIso = new Date().toISOString();
    const current = getState();
    const purged = purgeDeleted(current, nowIso);
    const generated = generateDueExpenses(purged, localDate(), { now: nowIso });
    const purgedSomething =
      purged.expenses.length !== current.expenses.length ||
      purged.settlements.length !== current.settlements.length ||
      purged.recurring.length !== current.recurring.length;
    if (generated.created.length > 0) {
      const restore = updateUndoable(() => generated.state);
      const count = generated.created.length;
      show(
        {
          message: `Added ${count} ${count === 1 ? 'bill' : 'bills'} that came due.`,
          undo: restore,
        },
        UNDO_MS,
      );
    } else if (purgedSomething) {
      updateState(() => purged);
    }
    void requestPersistentStorage();
  }, [ready, show]);

  const value = useMemo<LedgerContextValue>(() => {
    const household =
      state.households.find((h) => h.kind !== 'iou') ?? null;
    const allMembers = household ? state.members.filter((m) => m.householdId === household.id) : [];
    const members = allMembers.filter((m) => !m.deletedAt);
    const me = members.find((m) => m.id === state.deviceMemberId) ?? members[0] ?? null;
    return {
      state,
      ready,
      household,
      members,
      allMembers,
      me,
      today,
      saveFailed,
      commit,
      apply,
      notify,
      toast,
      dismissToast,
    };
  }, [state, ready, today, saveFailed, commit, apply, notify, toast, dismissToast]);

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}
