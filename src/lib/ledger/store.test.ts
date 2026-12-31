import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMember, createHousehold } from './actions';
import { emptyState } from './model';
import { createSyncEngine, type SyncConfig } from './sync';

class FakeStorage {
  data = new Map<string, string>();
  failWrites = false;
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failWrites) {
      throw new Error('quota');
    }
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

let storage: FakeStorage;

async function freshStore() {
  vi.resetModules();
  return import('./store');
}

beforeEach(() => {
  storage = new FakeStorage();
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ledger store', () => {
  it('starts empty and round trips through storage', async () => {
    const store = await freshStore();
    expect(store.getState()).toEqual(emptyState());
    store.updateState((s) => createHousehold(s, { name: 'Flat', myName: 'Me' }).state);
    expect(JSON.parse(storage.data.get('baant:v1')!).households).toHaveLength(1);

    const reloaded = await freshStore();
    expect(reloaded.getState().households[0]?.name).toBe('Flat');
    expect(reloaded.getState().deviceMemberId).not.toBeNull();
  });

  it('notifies subscribers until they unsubscribe', async () => {
    const store = await freshStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.updateState((s) => s);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    store.updateState((s) => s);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('preserves unreadable data and starts empty', async () => {
    storage.data.set('baant:v1', '{not json');
    const store = await freshStore();
    expect(store.getState()).toEqual(emptyState());
    expect(storage.data.get('baant:v1:unreadable')).toBe('{not json');
    expect(store.getUnreadableBackup()).toBe('{not json');
    expect(store.getSaveFailed()).toBe(true);
  });

  it('treats invalid amounts and mismatched shares as unreadable', async () => {
    const bad = {
      ...emptyState(),
      expenses: [
        {
          id: 'e',
          householdId: 'h',
          date: '2025-01-01',
          note: '',
          amountPaise: 100,
          paidBy: 'a',
          shares: [{ memberId: 'a', paise: 99 }],
          categoryId: 'other',
          source: 'manual',
          createdAt: '',
          updatedAt: '',
        },
      ],
    };
    storage.data.set('baant:v1', JSON.stringify(bad));
    const store = await freshStore();
    expect(store.getState().expenses).toEqual([]);
    expect(storage.data.has('baant:v1:unreadable')).toBe(true);
  });

  it('validates paise and dates on restore', async () => {
    const store = await freshStore();
    const base = { ...emptyState(), settlements: [{ paise: 1.5, date: '2025-01-01' }] };
    expect(() => store.replaceState(base)).toThrow(/payment/);
    expect(() => store.replaceState({ ...emptyState(), version: 2 })).toThrow(/unsupported/);
    expect(() =>
      store.replaceState({ ...emptyState(), recurring: [{ amountPaise: 5, nextDue: 'soon' }] }),
    ).toThrow(/recurring/);
    store.replaceState(emptyState());
    expect(store.getSaveFailed()).toBe(false);
  });

  it('flags failed saves but keeps the in-memory change', async () => {
    const store = await freshStore();
    storage.failWrites = true;
    store.updateState((s) => createHousehold(s, { name: 'Flat' }).state);
    expect(store.getSaveFailed()).toBe(true);
    expect(store.getState().households).toHaveLength(1);
    storage.failWrites = false;
    store.updateState((s) => s);
    expect(store.getSaveFailed()).toBe(false);
  });

  it('undoes a mutation by restoring the earlier state', async () => {
    const store = await freshStore();
    store.updateState((s) => createHousehold(s, { name: 'Flat' }).state);
    const hh = store.getState().households[0]!.id;
    const undo = store.updateUndoable((s) => addMember(s, { householdId: hh, name: 'Riya' }).state);
    expect(store.getState().members).toHaveLength(1);
    undo();
    expect(store.getState().members).toHaveLength(0);
    expect(JSON.parse(storage.data.get('baant:v1')!).members).toHaveLength(0);
  });

  it('holds a sync through the undo window and preserves another change during undo', async () => {
    const store = await freshStore();
    vi.useFakeTimers();
    store.updateState((s) => createHousehold(s, { name: 'Flat' }).state);
    const householdId = store.getState().households[0]!.id;
    let config: SyncConfig | null = { householdId, deviceToken: 'token', memberId: 'me', cursor: 0, pushedUpTo: '' };
    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({ ok: true, data: { records: emptyState(), cursor: 1 } }),
    );
    const engine = createSyncEngine({
      fetchFn,
      now: () => new Date().toISOString(),
      getState: store.getState,
      updateState: store.updateState,
      getConfig: () => config,
      setConfig: (next) => { config = next; },
      beforeSync: store.waitForUndo,
    });

    const undo = store.updateUndoable((s) => addMember(s, { householdId, name: 'Riya' }).state);
    const syncing = engine.sync();
    await vi.advanceTimersByTimeAsync(store.UNDO_MS - 1);
    expect(fetchFn).not.toHaveBeenCalled();
    store.updateState((s) => addMember(s, { householdId, name: 'Meera' }).state);
    undo();
    await vi.advanceTimersByTimeAsync(1);
    expect(await syncing).toMatchObject({ ok: true });
    const sent = JSON.parse(fetchFn.mock.calls[0]![1]!.body as string);
    expect(sent.records.members.map((member: { name: string }) => member.name)).toEqual(['Meera']);
  });

  it('erases state', async () => {
    const store = await freshStore();
    store.updateState((s) => createHousehold(s, { name: 'Flat' }).state);
    store.eraseState();
    expect(storage.data.has('baant:v1')).toBe(false);
    expect(store.getState()).toEqual(emptyState());
  });

  it('never touches localStorage on the server', async () => {
    vi.unstubAllGlobals();
    const store = await freshStore();
    expect(store.getState()).toEqual(emptyState());
    expect(store.getServerState()).toEqual(emptyState());
    expect(() => store.updateState((s) => s)).not.toThrow();
    expect(store.getUnreadableBackup()).toBeNull();
  });
});
