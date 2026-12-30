import { describe, expect, it, vi } from 'vitest';
import { emptyState } from './model';
import { createSyncEngine, isSignedOut, syncErrorMessage, type SyncConfig } from './sync';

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

  it('treats an expired token as success too', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: false, reason: 'device_expired' }, 401));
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

describe('signed out phones', () => {
  it('explains both ways a phone loses access and how to rejoin', () => {
    expect(isSignedOut('unauthorized')).toBe(true);
    expect(isSignedOut('device_expired')).toBe(true);
    expect(isSignedOut('offline')).toBe(false);
    expect(syncErrorMessage('unauthorized')).toMatch(/sign in again with a new invite/i);
    expect(syncErrorMessage('device_expired')).toMatch(/sign in again with a new invite/i);
    expect(syncErrorMessage('device_expired')).not.toMatch(/—/);
  });

  it('hands the server answer to the caller when a sync is turned away', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: false, reason: 'device_expired' }, 401));
    const { engine, config: now } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.sync()).toEqual({ ok: false, reason: 'device_expired' });
    // The token is kept so the phone can say what happened. Only a new invite replaces it.
    expect(now()).not.toBeNull();
  });
});

describe('device management calls', () => {
  it('lists phones with a GET and the bearer token', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: true, data: { devices: [] } }));
    const { engine } = setup(fetchFn as unknown as typeof fetch);
    expect(await engine.listDevices()).toEqual({ ok: true, data: { devices: [] } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/devices');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer bd_secret');
  });

  it('signs out one phone by id', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: true, data: { removed: true } }));
    const { engine } = setup(fetchFn as unknown as typeof fetch);
    await engine.removeDevice('d9');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/devices/remove');
    expect(JSON.parse(String(init.body))).toEqual({ deviceId: 'd9' });
  });

  it('asks for a one-time move invite for one member', async () => {
    const fetchFn = vi.fn(async () => reply({ ok: true, data: { inviteToken: 'bi_x', inviteUrl: '/join/bi_x', expiresAt: 'later' } }));
    const { engine } = setup(fetchFn as unknown as typeof fetch);
    await engine.moveInvite('m2');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/invites');
    expect(JSON.parse(String(init.body))).toEqual({ moveMemberId: 'm2' });
  });

  it('does nothing without a share', async () => {
    const fetchFn = vi.fn();
    const { engine } = setup(fetchFn as unknown as typeof fetch, null);
    expect((await engine.listDevices()).ok).toBe(false);
    expect((await engine.removeDevice('d')).ok).toBe(false);
    expect((await engine.moveInvite('m')).ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
