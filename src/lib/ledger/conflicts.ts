import type { ConflictNote } from './sync';

/**
 * A small device-only log of edits that lost to a flatmate's newer edit. Kept apart from the
 * ledger (never synced, never in backups) so it needs no server model.
 */
export const CONFLICTS_KEY = 'baant:conflicts';
const MAX_NOTES = 20;

let snapshot: ConflictNote[] | undefined;
const EMPTY: ConflictNote[] = [];
const listeners = new Set<() => void>();

function read(): ConflictNote[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CONFLICTS_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter(
          (n): n is ConflictNote =>
            typeof n === 'object' && n !== null && typeof (n as ConflictNote).id === 'string' && typeof (n as ConflictNote).label === 'string',
        )
      : EMPTY;
  } catch {
    return EMPTY;
  }
}

function write(next: ConflictNote[]): void {
  snapshot = next;
  try {
    localStorage.setItem(CONFLICTS_KEY, JSON.stringify(next));
  } catch {
    // The in-memory list still shows for this session.
  }
  listeners.forEach((l) => l());
}

export function getConflicts(): ConflictNote[] {
  if (typeof localStorage === 'undefined') {
    return EMPTY;
  }
  return (snapshot ??= read());
}

export function getServerConflicts(): ConflictNote[] {
  return EMPTY;
}

export function subscribeConflicts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Newest first, one note per record, at most 20. */
export function addConflicts(notes: ConflictNote[]): void {
  const ids = new Set(notes.map((n) => n.id));
  write([...notes, ...getConflicts().filter((n) => !ids.has(n.id))].slice(0, MAX_NOTES));
}

export function dismissConflict(id: string): void {
  write(getConflicts().filter((n) => n.id !== id));
}

export function clearConflicts(): void {
  write([]);
}

/** Test helper: forget the cached copy so the next read hits localStorage. */
export function resetConflictsCache(): void {
  snapshot = undefined;
  listeners.forEach((l) => l());
}

export function conflictText(note: ConflictNote): string {
  const what = note.kind === 'expense' ? 'expense' : note.kind === 'payment' ? 'payment' : 'bill';
  return note.deleted
    ? `A flatmate deleted the ${what} ${note.label}. Your edit was replaced.`
    : `A flatmate changed the ${what} ${note.label}. Your edit was replaced.`;
}
