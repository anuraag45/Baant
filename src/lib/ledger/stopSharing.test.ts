import { describe, expect, it, vi } from 'vitest';
import { emptyState } from './model';
import { createSyncEngine, type SyncConfig } from './sync';

const config: SyncConfig = {
  householdId: 'h1',
  deviceToken: 'bd_secret',
  memberId: 'm1',
  cursor: 4,
  pushedUpTo: '2025-06-01T00:00:00.000Z',
};

function setup(fetchFn: typeof fetch, initial: SyncConfig | null = config) {
  let current = initial;
  const setConfig = vi.fn((next: SyncConfig | null) => {
    current = next;
  });
  const engine = createSyncEngine({
    fetchFn,
    now: () => '2025-06-02T00:00:00.000Z',
    getState: emptyState,
    updateState: () => {},
    getConfig: () => current,
    setConfig,
  });
  return { engine, setConfig, config: () => current };
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('stopSharing', () => {
  it('calls the leave endpoint with the device token and clears the sync state', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: true, data: { left: true } }));
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.stopSharing()).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/devices/leave');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer bd_secret');
    expect(now()).toBeNull();
  });

  it('clears local state before the network answers', async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    const done = engine.stopSharing();
    expect(now()).toBeNull();
    release(reply({ ok: true, data: { left: true } }));
    expect(await done).toBe(true);
  });

  it('still clears the sync state when offline and reports the server was not told', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('network down');
    });
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.stopSharing()).toBe(false);
    expect(now()).toBeNull();
  });

  it('still clears the sync state when the server errors', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: false, reason: 'error' }, 500));
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.stopSharing()).toBe(false);
    expect(now()).toBeNull();
  });

  it('treats an already revoked token as success', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: false, reason: 'unauthorized' }, 401));
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.stopSharing()).toBe(true);
    expect(now()).toBeNull();
  });

  it('does not call the server when the phone is not shared', async () => {
    const fetchFn = vi.fn();
    const { engine } = setup(fetchFn as unknown as typeof fetch, null);
    expect(await engine.stopSharing()).toBe(true);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does not bring the config back when a sync finishes after stopping', async () => {
    let release: (r: Response) => void = () => {};
    const fetchFn = vi.fn((url: string) =>
      url === '/api/sync'
        ? new Promise<Response>((resolve) => (release = resolve))
        : Promise.resolve(reply({ ok: true, data: { left: true } })),
    );
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    const syncing = engine.sync();
    await engine.stopSharing();
    release(reply({ ok: true, data: { cursor: 9, records: { households: [], members: [], expenses: [], settlements: [], recurring: [] } } }));
    await syncing;
    expect(now()).toBeNull();
  });
});
