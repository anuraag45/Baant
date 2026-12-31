// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityRow } from '@/components/ActivityRow';
import { ActivityScreen } from '@/components/ActivityScreen';
import { JoinScreen } from '@/components/JoinScreen';
import { SettingsScreen } from '@/components/SettingsScreen';
import { ShareSection } from '@/components/ShareSection';
import { SignedOutBanner } from '@/components/SignedOutBanner';
import { SyncContext, SyncProvider, useSync, type SyncContextValue } from '@/components/SyncProvider';
import { addSettlement } from '@/lib/ledger/actions';
import { getState, updateState } from '@/lib/ledger/store';
import { setSyncConfig } from '@/lib/ledger/sync';
import type { ActivityItem } from '@/lib/ledger/selectors';
import { renderInLedger, resetStore, seedFlat, spend, TODAY } from '@/test/helpers';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => '/',
}));

const fetchMock = vi.fn();

beforeEach(() => {
  resetStore();
  replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  setSyncConfig(null);
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

// ---------- delete by swipe or button ----------

function swipe(el: Element, from: number, to: number, type = 'touch') {
  fireEvent.pointerDown(el, { pointerId: 1, pointerType: type, clientX: from, clientY: 100 });
  fireEvent.pointerMove(el, { pointerId: 1, pointerType: type, clientX: (from + to) / 2, clientY: 102 });
  fireEvent.pointerMove(el, { pointerId: 1, pointerType: type, clientX: to, clientY: 102 });
  fireEvent.pointerUp(el, { pointerId: 1, pointerType: type, clientX: to, clientY: 102 });
}

function rowItem(): { item: ActivityItem; members: ReturnType<typeof getState>['members']; me: string } {
  const flat = seedFlat((s, f) => spend(s, f, 400, f.me, 'Milk run'));
  const state = getState();
  return {
    item: {
      type: 'expense',
      id: state.expenses[0]!.id,
      date: state.expenses[0]!.date,
      expense: state.expenses[0]!,
    } as ActivityItem,
    members: state.members,
    me: flat.me,
  };
}

describe('ActivityRow delete', () => {
  it('has a keyboard reachable Delete button named after the row, at least 44px wide', () => {
    const { item, members, me } = rowItem();
    const onDelete = vi.fn();
    render(<ActivityRow item={item} members={members} meId={me} onOpen={() => {}} onDelete={onDelete} />);
    const button = screen.getByRole('button', { name: 'Delete Milk run' });
    expect(button.className).toMatch(/\btap\b/);
    expect(button.className).toMatch(/\bw-11\b/);
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('shows no Delete button when the row cannot be deleted', () => {
    const { item, members, me } = rowItem();
    render(<ActivityRow item={item} members={members} meId={me} />);
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });

  it('deletes on a long swipe left and not on a short one', () => {
    const { item, members, me } = rowItem();
    const onDelete = vi.fn();
    const onOpen = vi.fn();
    const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={onOpen} onDelete={onDelete} />);
    const surface = container.querySelector('[style*="touch-action"]')!;
    swipe(surface, 300, 240);
    expect(onDelete).not.toHaveBeenCalled();
    swipe(surface, 300, 120);
    expect(onDelete).toHaveBeenCalledTimes(1);
    // The swipe must not also open the row.
    fireEvent.click(screen.getByRole('button', { name: /^milk run/i }));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^milk run/i }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('does not let a short swipe swallow a later mouse click', () => {
    const { item, members, me } = rowItem();
    const onOpen = vi.fn();
    const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={onOpen} onDelete={() => {}} />);
    const surface = container.querySelector('[style*="touch-action"]')!;
    swipe(surface, 300, 240);
    // A hybrid device: the next press is a mouse, and no click came for the swipe.
    fireEvent.pointerDown(surface, { pointerId: 3, pointerType: 'mouse', clientX: 50, clientY: 100 });
    fireEvent.click(screen.getByRole('button', { name: /^milk run/i }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for the swipe\'s click after a moment', () => {
    vi.useFakeTimers();
    try {
      const { item, members, me } = rowItem();
      const onOpen = vi.fn();
      const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={onOpen} onDelete={() => {}} />);
      swipe(container.querySelector('[style*="touch-action"]')!, 300, 240);
      vi.advanceTimersByTime(500);
      fireEvent.click(screen.getByRole('button', { name: /^milk run/i }));
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores swipes to the right and mostly vertical drags', () => {
    const { item, members, me } = rowItem();
    const onDelete = vi.fn();
    const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={() => {}} onDelete={onDelete} />);
    const surface = container.querySelector('[style*="touch-action"]')!;
    swipe(surface, 100, 300);
    fireEvent.pointerDown(surface, { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 100 });
    fireEvent.pointerMove(surface, { pointerId: 2, pointerType: 'touch', clientX: 200, clientY: 300 });
    fireEvent.pointerUp(surface, { pointerId: 2, pointerType: 'touch', clientX: 100, clientY: 400 });
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('leaves mouse users to the button', () => {
    const { item, members, me } = rowItem();
    const onDelete = vi.fn();
    const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={() => {}} onDelete={onDelete} />);
    swipe(container.querySelector('[style*="touch-action"]')!, 300, 100, 'mouse');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('turns off the slide animation for people who prefer reduced motion', () => {
    const { item, members, me } = rowItem();
    const { container } = render(<ActivityRow item={item} members={members} meId={me} onOpen={() => {}} onDelete={() => {}} />);
    expect(container.querySelector('.motion-reduce\\:transition-none')).not.toBeNull();
  });
});

describe('Activity delete with Undo', () => {
  it('deletes with the row button and Undo brings it back', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me, 'Milk run'));
    renderInLedger(<ActivityScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Milk run' }));
    expect(getState().expenses[0]!.deletedAt).toBeDefined();
    expect(screen.getByText('Deleted Milk run.')).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    });
    expect(getState().expenses[0]!.deletedAt).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Delete Milk run' })).toBeInTheDocument();
  });

  it('deletes by swiping an expense and Undo restores it', () => {
    seedFlat((s, f) => spend(s, f, 400, f.me, 'Milk run'));
    const { container } = renderInLedger(<ActivityScreen />);
    swipe(container.querySelector('[style*="touch-action"]')!, 320, 80);
    expect(getState().expenses[0]!.deletedAt).toBeDefined();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    });
    expect(getState().expenses[0]!.deletedAt).toBeUndefined();
  });

  it('deletes a payment by button and Undo restores it', () => {
    const flat = seedFlat();
    updateState((s) =>
      addSettlement(s, { householdId: flat.householdId, from: flat.riya, to: flat.me, paise: 5000, date: TODAY, method: 'cash' }).state,
    );
    renderInLedger(<ActivityScreen />);
    fireEvent.click(screen.getByRole('button', { name: /^Delete Riya paid You/ }));
    expect(getState().settlements[0]!.deletedAt).toBeDefined();
    expect(screen.getByText('Deleted that payment.')).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    });
    expect(getState().settlements[0]!.deletedAt).toBeUndefined();
  });
});

// ---------- removing people ----------

describe('Settings: removing a person', () => {
  const open = (name: string) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
    return screen.getByRole('dialog');
  };

  it('explains why a person with a balance cannot be removed and offers Settle first', () => {
    seedFlat((s, f) => spend(s, f, 400, f.arjun, 'Dinner'));
    renderInLedger(<SettingsScreen />);
    const dialog = open('Arjun');
    expect(within(dialog).getByText(/Arjun is still owed ₹300\. Settle first, then remove them\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Settle first' })).toHaveAttribute('href', '/');
    expect(within(dialog).queryByRole('button', { name: /^remove arjun/i })).not.toBeInTheDocument();
    expect(getState().members.every((m) => !m.deletedAt)).toBe(true);
  });

  it('removes a settled person with an Undo toast and lists them under Removed', () => {
    const flat = seedFlat();
    renderInLedger(<SettingsScreen />);
    const dialog = open('Meera');
    fireEvent.click(within(dialog).getByRole('button', { name: /remove meera/i }));
    expect(getState().members.find((m) => m.id === flat.meera)?.deletedAt).toBeDefined();
    expect(screen.getByText('Removed Meera.')).toBeInTheDocument();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /undo/i }));
    });
    expect(getState().members.find((m) => m.id === flat.meera)?.deletedAt).toBeUndefined();
  });

  it('adds a removed person back from the Removed list', () => {
    const flat = seedFlat();
    renderInLedger(<SettingsScreen />);
    fireEvent.click(within(open('Meera')).getByRole('button', { name: /remove meera/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Meera back' }));
    expect(getState().members.find((m) => m.id === flat.meera)?.deletedAt).toBeUndefined();
  });

  it('says you cannot remove yourself', () => {
    const flat = seedFlat();
    renderInLedger(<SettingsScreen />);
    const dialog = open('You');
    expect(within(dialog).getByText(/cannot remove yourself/i)).toBeInTheDocument();
    expect(getState().members.find((m) => m.id === flat.me)?.deletedAt).toBeUndefined();
  });

  it('keeps names of removed people in the history', () => {
    const flat = seedFlat((s, f) => spend(s, f, 300, f.meera, 'Gas'));
    updateState((s) =>
      addSettlement(
        addSettlement(addSettlement(s, { householdId: flat.householdId, from: flat.me, to: flat.meera, paise: 7500, date: TODAY, method: 'cash' }).state, {
          householdId: flat.householdId, from: flat.riya, to: flat.meera, paise: 7500, date: TODAY, method: 'cash',
        }).state,
        { householdId: flat.householdId, from: flat.arjun, to: flat.meera, paise: 7500, date: TODAY, method: 'cash' },
      ).state,
    );
    const { unmount } = renderInLedger(<SettingsScreen />);
    fireEvent.click(within(open('Meera')).getByRole('button', { name: /remove meera/i }));
    unmount();
    renderInLedger(<ActivityScreen />);
    expect(screen.getByRole('button', { name: /^Gas/ })).toHaveTextContent('Meera paid');
  });
});

// ---------- phones list, sign out, move ----------

const devices = [
  { id: 'd1', memberId: 'm-me', label: 'Android phone', createdAt: '2025-06-01T00:00:00.000Z', lastSeenAt: new Date().toISOString(), isYou: true },
  { id: 'd2', memberId: 'm-riya', label: 'iPhone', createdAt: '2025-06-02T00:00:00.000Z', lastSeenAt: null, isYou: false },
];

const sync: SyncContextValue = {
  shared: true,
  status: 'synced',
  waiting: 0,
  message: '',
  signedOut: false,
  config: null,
  syncNow: vi.fn(async () => {}),
};

function sharedSetup() {
  const flat = seedFlat();
  const state = getState();
  const list = devices.map((d) => ({
    ...d,
    memberId: d.isYou ? flat.me : flat.riya,
  }));
  setSyncConfig({ householdId: state.households[0]!.id, deviceToken: 'bd_secret', memberId: flat.me, cursor: 1, pushedUpTo: '2025-06-01T00:00:00.000Z' });
  return { flat, list };
}

function renderShare(value: Partial<SyncContextValue> = {}) {
  return renderInLedger(
    <SyncContext.Provider value={{ ...sync, ...value }}>
      <ShareSection />
    </SyncContext.Provider>,
  );
}

describe('phones signed in', () => {
  it('loads when opened, names each phone and signs out another phone', async () => {
    const { list } = sharedSetup();
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/devices/remove' ? json({ ok: true, data: { removed: true } }) : json({ ok: true, data: { devices: list } }),
    );
    renderShare();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Phones signed in'));
    expect(await screen.findByText('Riya')).toBeInTheDocument();
    expect(screen.getByText('Aman (this phone)')).toBeInTheDocument();
    expect(screen.getByText(/iPhone · Not used yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign out aman/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: "Sign out Riya's phone" }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === '/api/devices/remove')).toBe(true));
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/devices/remove')!;
    expect(JSON.parse(String(call[1].body))).toEqual({ deviceId: 'd2' });
    expect(await screen.findByText(/Signed out Riya's phone\. They can rejoin with a new invite\./)).toBeInTheDocument();
  });

  it('makes a one-time move link for a person', async () => {
    const { list, flat } = sharedSetup();
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/invites'
        ? json({ ok: true, data: { inviteToken: 'bi_move', inviteUrl: '/join/bi_move', expiresAt: 'later' } })
        : json({ ok: true, data: { devices: list } }),
    );
    renderShare();
    fireEvent.click(screen.getByText('Phones signed in'));
    fireEvent.click(await screen.findByRole('button', { name: 'Move me to a new phone' }));
    expect(await screen.findByTestId('invite-link')).toHaveTextContent('/join/bi_move');
    expect(screen.getByText(/One-time link for your new phone/)).toBeInTheDocument();
    const invite = fetchMock.mock.calls.find((c) => c[0] === '/api/invites')!;
    expect(JSON.parse(String(invite[1].body))).toEqual({ moveMemberId: flat.me });
  });

  it('offers Move to new phone only for this phone, never for a flatmate\'s', async () => {
    const { list } = sharedSetup();
    fetchMock.mockImplementation(async () => json({ ok: true, data: { devices: list } }));
    renderShare();
    fireEvent.click(screen.getByText('Phones signed in'));
    expect(await screen.findByRole('button', { name: 'Move me to a new phone' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /to a new phone/ })).toHaveLength(1);
  });

  it('shows a plain message when the list cannot load', async () => {
    sharedSetup();
    fetchMock.mockResolvedValue(json({ ok: false, reason: 'rate_limited' }, 429));
    renderShare();
    fireEvent.click(screen.getByText('Phones signed in'));
    expect(await screen.findByText(/too many tries/i)).toBeInTheDocument();
  });
});

describe('signed out recovery', () => {
  const message = 'This phone was signed out of the household. Sign in again with a new invite link. Your ledger here is safe.';

  it('shows a banner on every screen that says how to rejoin', () => {
    render(
      <SyncContext.Provider value={{ ...sync, status: 'error', signedOut: true, message }}>
        <SignedOutBanner />
      </SyncContext.Provider>,
    );
    expect(screen.getByText(/sign in again with a new invite link/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See how' })).toHaveAttribute('href', '/settings');
  });

  it('shows nothing when this phone is fine', () => {
    render(
      <SyncContext.Provider value={sync}>
        <SignedOutBanner />
      </SyncContext.Provider>,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('explains the fix in Settings and hides the phones list', () => {
    sharedSetup();
    renderShare({ status: 'error', signedOut: true, message });
    expect(screen.getByText('Sign in again with a new invite')).toBeInTheDocument();
    expect(screen.getByText(/ask a flatmate to tap invite flatmate/i)).toBeInTheDocument();
    expect(screen.queryByText('Phones signed in')).not.toBeInTheDocument();
  });
});

// ---------- join to move ----------

describe('JoinScreen with a move link', () => {
  it('shows who is moving and joins as that person in one tap', async () => {
    seedFlat();
    const peek = {
      ok: true,
      data: {
        householdName: 'Flat 9',
        moveMemberId: 'm2',
        members: [
          { id: 'm1', name: 'Aman', taken: true },
          { id: 'm2', name: 'Riya', taken: true },
        ],
      },
    };
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/invites/peek'
        ? json(peek)
        : json({ ok: true, data: { householdId: 'h9', memberId: 'm2', deviceToken: 'bd_new', records: { households: [], members: [], expenses: [], settlements: [], recurring: [] }, cursor: 3 } }),
    );
    render(<JoinScreen token="bi_move" />);
    expect(await screen.findByRole('heading', { name: 'Move to this phone' })).toBeInTheDocument();
    expect(screen.getByText('Riya')).toBeInTheDocument();
    expect(screen.getByText(/old phone is signed out/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move to this phone' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    const redeem = fetchMock.mock.calls.find((c) => c[0] === '/api/invites/redeem')!;
    expect(JSON.parse(String(redeem[1].body))).toMatchObject({ token: 'bi_move', memberId: 'm2' });
  });
});

// ---------- provider ----------

describe('SyncProvider when the server turns the phone away', () => {
  function Probe() {
    const { signedOut, message, status, syncNow } = useSync();
    return (
      <>
        <p data-testid="probe">{status}|{String(signedOut)}|{message}</p>
        <button type="button" onClick={() => void syncNow()}>Retry sync</button>
      </>
    );
  }

  it.each([
    ['device_expired', /not synced for a long time/i],
    ['unauthorized', /signed out of the household/i],
  ])('flags %s once, explains it, and stops asking', async (reason, copy) => {
    sharedSetup();
    fetchMock.mockResolvedValue(json({ ok: false, reason }, 401));
    renderInLedger(
      <SyncProvider>
        <Probe />
      </SyncProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('error|true|'));
    expect(screen.getByTestId('probe')).toHaveTextContent(copy);
    expect(screen.getByTestId('probe')).toHaveTextContent(/new invite/i);
    const calls = fetchMock.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('clears the flag when a new invite gives the phone a new token', async () => {
    sharedSetup();
    fetchMock.mockResolvedValue(json({ ok: false, reason: 'unauthorized' }, 401));
    renderInLedger(
      <SyncProvider>
        <Probe />
      </SyncProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('error|true|'));
    fetchMock.mockResolvedValue(json({ ok: true, data: { records: { households: [], members: [], expenses: [], settlements: [], recurring: [] }, cursor: 2 } }));
    act(() => {
      setSyncConfig({ householdId: getState().households[0]!.id, deviceToken: 'bd_fresh', memberId: 'm', cursor: 0, pushedUpTo: '' });
    });
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('synced|false|'));
  });

  it('keeps a 403 visible on remount and sends again only when asked', async () => {
    sharedSetup();
    fetchMock.mockResolvedValue(json({ ok: false, reason: 'forbidden' }, 403));
    const view = renderInLedger(<SyncProvider><Probe /></SyncProvider>);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('error|false|Sync paused'));
    expect(screen.getByTestId('probe')).toHaveTextContent(/cannot remove yourself/i);
    view.unmount();
    renderInLedger(<SyncProvider><Probe /></SyncProvider>);
    expect(screen.getByTestId('probe')).toHaveTextContent('error|false|Sync paused');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(json({ ok: true, data: { records: { households: [], members: [], expenses: [], settlements: [], recurring: [] }, cursor: 2 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }));
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('synced|false|'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
