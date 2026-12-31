import { emptyState, RECORD_KEYS, type LedgerState } from './model';

/**
 * Versioned localStorage store, shaped for React's useSyncExternalStore:
 * subscribe + getState (client snapshot) + getServerState (server snapshot).
 * Nothing touches localStorage on the server.
 */

export const STORAGE_KEY = 'baant:v1';
export const UNREADABLE_KEY = `${STORAGE_KEY}:unreadable`;
export const UNDO_MS = 6000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const SERVER_STATE: LedgerState = emptyState();

let snapshot: LedgerState | undefined;
let saveFailed = false;
let undoUntil = 0;
const listeners = new Set<() => void>();

function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function isPaise(value: unknown, allowZero: boolean): boolean {
  return Number.isSafeInteger(value) && (value as number) >= (allowZero ? 0 : 1);
}

/** Throws a readable error unless the value is a well-formed ledger state. */
export function validateState(value: unknown): LedgerState {
  if (!value || typeof value !== 'object') {
    throw new Error('Saved data is not an object.');
  }
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || RECORD_KEYS.some((key) => !Array.isArray(v[key]))) {
    throw new Error('Saved data has an unsupported shape.');
  }
  if (v.deviceMemberId !== null && typeof v.deviceMemberId !== 'string') {
    throw new Error('Saved data has an invalid device member.');
  }

  const state = v as unknown as LedgerState;
  for (const e of state.expenses) {
    if (!isPaise(e.amountPaise, false) || !DATE_PATTERN.test(e.date)) {
      throw new Error('An expense contains an invalid date or amount.');
    }
    if (!Array.isArray(e.shares) || e.shares.some((s) => !isPaise(s.paise, true))) {
      throw new Error('An expense contains an invalid share.');
    }
    if (e.shares.reduce((sum, s) => sum + s.paise, 0) !== e.amountPaise) {
      throw new Error('An expense has shares that do not add up.');
    }
  }
  for (const s of state.settlements) {
    if (!isPaise(s.paise, false) || !DATE_PATTERN.test(s.date)) {
      throw new Error('A payment contains an invalid date or amount.');
    }
  }
  for (const r of state.recurring) {
    if (!isPaise(r.amountPaise, false) || !DATE_PATTERN.test(r.nextDue)) {
      throw new Error('A recurring bill contains an invalid date or amount.');
    }
  }
  return state;
}

function load(): LedgerState {
  if (!hasStorage()) {
    return emptyState();
  }
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return emptyState();
    }
    return validateState(JSON.parse(raw));
  } catch {
    // Keep the unreadable text so nothing is lost, then start empty.
    saveFailed = true;
    if (raw) {
      try {
        localStorage.setItem(UNREADABLE_KEY, raw);
      } catch {
        // Storage is full or blocked; saveFailed is already set.
      }
    }
    return emptyState();
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function persist(next: LedgerState): void {
  if (!hasStorage()) {
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
}

export function getState(): LedgerState {
  if (!hasStorage()) {
    return SERVER_STATE;
  }
  return (snapshot ??= load());
}

export function getServerState(): LedgerState {
  return SERVER_STATE;
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSaveFailed(): boolean {
  return saveFailed;
}

export function updateState(change: (state: LedgerState) => LedgerState): void {
  const next = change(getState());
  snapshot = next;
  persist(next);
  emit();
}

/** Wait before taking a sync snapshot so undoable records never reach other phones early. */
export async function waitForUndo(): Promise<void> {
  while (Date.now() < undoUntil) {
    await new Promise((resolve) => setTimeout(resolve, undoUntil - Date.now()));
  }
}

function undoRecords<T extends { id: string }>(before: T[], after: T[], current: T[]): T[] {
  if (before === after) return current;
  const previous = new Map(before.map((record) => [record.id, record]));
  const changed = new Map(after.map((record) => [record.id, record]));
  const restored = current.flatMap((record) => {
    if (changed.get(record.id) !== record) return [record];
    const original = previous.get(record.id);
    return original ? [original] : [];
  });
  const currentIds = new Set(current.map((record) => record.id));
  return restored.concat(before.filter((record) => !changed.has(record.id) && !currentIds.has(record.id)));
}

/** Reverts the batch without discarding changes that arrived while the toast was open. */
export function updateUndoable(change: (state: LedgerState) => LedgerState): () => void {
  const before = getState();
  const after = change(before);
  const deadline = Date.now() + UNDO_MS;
  undoUntil = deadline;
  updateState(() => after);
  return () => {
    if (Date.now() >= deadline) return;
    updateState((current) =>
      current === after
        ? before
        : {
            ...current,
            households: undoRecords(before.households, after.households, current.households),
            members: undoRecords(before.members, after.members, current.members),
            expenses: undoRecords(before.expenses, after.expenses, current.expenses),
            settlements: undoRecords(before.settlements, after.settlements, current.settlements),
            recurring: undoRecords(before.recurring, after.recurring, current.recurring),
            deviceMemberId: current.deviceMemberId === after.deviceMemberId ? before.deviceMemberId : current.deviceMemberId,
          },
    );
  };
}

/** Replaces the state after validating it (used by JSON restore). Throws on bad data. */
export function replaceState(value: unknown): void {
  const next = validateState(value);
  undoUntil = 0;
  snapshot = next;
  persist(next);
  emit();
}

export function getUnreadableBackup(): string | null {
  try {
    return hasStorage() ? localStorage.getItem(UNREADABLE_KEY) : null;
  } catch {
    return null;
  }
}

export function eraseState(): void {
  undoUntil = 0;
  if (hasStorage()) {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore; the in-memory state is still cleared.
    }
  }
  snapshot = emptyState();
  saveFailed = false;
  emit();
}

/** Asks the browser not to evict our data. Resolves null when unsupported. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return null;
  }
  return navigator.storage.persist();
}
