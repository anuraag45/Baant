// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsScreen } from '@/components/SettingsScreen';
import { ShareSection } from '@/components/ShareSection';
import { SyncContext, type SyncContextValue } from '@/components/SyncProvider';
import { getState } from '@/lib/ledger/store';
import { getSyncConfig, setSyncConfig, SYNC_KEY } from '@/lib/ledger/sync';
import { renderInLedger, resetStore, seedFlat } from '@/test/helpers';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/settings',
}));

const fetchMock = vi.fn();

beforeEach(() => {
  resetStore();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { left: true } })));
  vi.stubGlobal('fetch', fetchMock);
  setSyncConfig({
    householdId: 'h1',
    deviceToken: 'bd_secret',
    memberId: 'm1',
    cursor: 3,
    pushedUpTo: '2025-06-01T00:00:00.000Z',
  });
});

afterEach(() => {
  setSyncConfig(null);
  vi.unstubAllGlobals();
});

const sync: SyncContextValue = {
  shared: true,
  status: 'synced',
  waiting: 0,
  message: '',
  signedOut: false,
  config: null,
  syncNow: vi.fn(async () => {}),
};

describe('erase everything on a shared phone', () => {
  it('clears the ledger and baant:sync, and tells the server this phone left', async () => {
    seedFlat();
    renderInLedger(<SettingsScreen />);
    expect(localStorage.getItem(SYNC_KEY)).not.toBeNull();
    fireEvent.change(screen.getByLabelText(/type erase to confirm/i), { target: { value: 'ERASE' } });
    fireEvent.click(screen.getByRole('button', { name: /erase all data/i }));
    expect(localStorage.getItem(SYNC_KEY)).toBeNull();
    expect(getSyncConfig()).toBeNull();
    expect(getState().households).toHaveLength(0);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/devices/leave');
  });

  it('still erases everything when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('network down'));
    seedFlat();
    renderInLedger(<SettingsScreen />);
    fireEvent.change(screen.getByLabelText(/type erase to confirm/i), { target: { value: 'ERASE' } });
    fireEvent.click(screen.getByRole('button', { name: /erase all data/i }));
    expect(localStorage.getItem(SYNC_KEY)).toBeNull();
    expect(getState().households).toHaveLength(0);
  });
});

describe('stop sharing confirmation', () => {
  const view = () =>
    renderInLedger(
      <SyncContext.Provider value={sync}>
        <ShareSection />
      </SyncContext.Provider>,
    );

  it('moves focus into the confirmation and back out again', () => {
    seedFlat();
    view();
    fireEvent.click(screen.getByRole('button', { name: /stop sharing on this phone/i }));
    expect(screen.getByRole('button', { name: /keep sharing/i })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /keep sharing/i }));
    expect(screen.getByRole('button', { name: /stop sharing on this phone/i })).toHaveFocus();
  });

  it('leaves on the server and clears the sync config', async () => {
    seedFlat();
    view();
    fireEvent.click(screen.getByRole('button', { name: /stop sharing on this phone/i }));
    fireEvent.click(screen.getByRole('button', { name: /yes, stop/i }));
    expect(getSyncConfig()).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0]![0])).toBe('/api/devices/leave');
    expect(await screen.findByText(/stopped sharing on this phone\. your ledger is still here/i)).toBeInTheDocument();
  });

  it('says so when the server was not reached, and still stops', async () => {
    fetchMock.mockRejectedValue(new TypeError('network down'));
    seedFlat();
    view();
    fireEvent.click(screen.getByRole('button', { name: /stop sharing on this phone/i }));
    fireEvent.click(screen.getByRole('button', { name: /yes, stop/i }));
    expect(getSyncConfig()).toBeNull();
    expect(await screen.findByText(/server could not be reached/i)).toBeInTheDocument();
  });
});
