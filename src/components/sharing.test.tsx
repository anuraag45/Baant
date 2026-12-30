// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JoinScreen } from '@/components/JoinScreen';
import { ShareSection } from '@/components/ShareSection';
import { SyncChip } from '@/components/SyncChip';
import { SyncContext, type SyncContextValue } from '@/components/SyncProvider';
import { inviteWhatsappHref } from '@/lib/inviteMessage';
import { getState } from '@/lib/ledger/store';
import { getSyncConfig, setSyncConfig } from '@/lib/ledger/sync';
import { renderInLedger, resetStore, seedFlat, spend } from '@/test/helpers';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => '/',
}));

const engine = {
  peek: vi.fn(),
  join: vi.fn(),
  startSharing: vi.fn(),
  newInvite: vi.fn(),
  stopSharing: vi.fn(),
  sync: vi.fn(),
};
vi.mock('@/lib/ledger/syncBrowser', () => ({ browserEngine: () => engine }));

beforeEach(() => {
  resetStore();
  setSyncConfig(null);
  replace.mockReset();
  for (const fn of Object.values(engine)) fn.mockReset();
});

afterEach(() => {
  setSyncConfig(null);
});

const base: SyncContextValue = {
  shared: true,
  status: 'synced',
  waiting: 0,
  message: '',
  signedOut: false,
  config: null,
  syncNow: vi.fn(async () => {}),
};

function chip(value: Partial<SyncContextValue>) {
  return render(
    <SyncContext.Provider value={{ ...base, ...value }}>
      <SyncChip />
    </SyncContext.Provider>,
  );
}

describe('SyncChip', () => {
  it('shows nothing for a phone-only household', () => {
    const { container } = chip({ shared: false, status: 'local' });
    expect(container).toBeEmptyDOMElement();
  });

  it('says Synced, Syncing and Offline with waiting changes', () => {
    chip({});
    expect(screen.getByRole('status')).toHaveTextContent('Synced');
    cleanupAndRender({ status: 'syncing' }, 'Syncing');
    cleanupAndRender({ status: 'offline', waiting: 3 }, 'Offline · 3 waiting');
  });

  it('offers a retry on error', () => {
    const syncNow = vi.fn(async () => {});
    chip({ status: 'error', message: 'No connection right now.', syncNow });
    const button = screen.getByRole('button', { name: /sync error/i });
    expect(button).toHaveTextContent('Retry');
    fireEvent.click(button);
    expect(syncNow).toHaveBeenCalled();
  });
});

function cleanupAndRender(value: Partial<SyncContextValue>, text: string) {
  document.body.innerHTML = '';
  chip(value);
  expect(screen.getByRole('status')).toHaveTextContent(text);
}

describe('ShareSection', () => {
  it('shares, then shows the link with WhatsApp and copy', async () => {
    seedFlat();
    engine.startSharing.mockResolvedValue({ ok: true, data: { inviteUrl: 'https://baant.test/join/bi_abc' } });
    renderInLedger(<ShareSection />);
    fireEvent.click(screen.getByRole('button', { name: /share this household/i }));
    expect(await screen.findByTestId('invite-link')).toHaveTextContent('https://baant.test/join/bi_abc');
    const whatsapp = screen.getByRole('link', { name: /send on whatsapp/i });
    expect(whatsapp.getAttribute('href')).toBe(inviteWhatsappHref('Flat 4B', 'https://baant.test/join/bi_abc'));
    expect(whatsapp.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/\?text=/);
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument();
  });

  it('shows a friendly message when the server has no sharing', async () => {
    seedFlat();
    engine.startSharing.mockResolvedValue({ ok: false, reason: 'unavailable' });
    renderInLedger(<ShareSection />);
    fireEvent.click(screen.getByRole('button', { name: /share this household/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not set up on this server/i);
    expect(getState().households).toHaveLength(1);
  });
});

describe('JoinScreen', () => {
  const invite = {
    householdName: 'Flat 9',
    members: [
      { id: 'm1', name: 'Aman', taken: true },
      { id: 'm2', name: 'Riya', taken: false },
    ],
  };

  it('lets the visitor pick who they are and join', async () => {
    engine.peek.mockResolvedValue({ ok: true, data: invite });
    engine.join.mockResolvedValue({ ok: true, data: { householdId: 'h' } });
    render(<JoinScreen token="bi_x" />);
    expect(await screen.findByRole('heading', { name: 'Join Flat 9' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Aman/ })).toBeDisabled();
    const join = screen.getByRole('button', { name: 'Join Flat 9' });
    // One free person is preselected.
    expect(join).toBeEnabled();
    fireEvent.click(join);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(engine.join).toHaveBeenCalledWith('bi_x', { memberId: 'm2' });
  });

  it('joins as a new person by name', async () => {
    engine.peek.mockResolvedValue({ ok: true, data: invite });
    engine.join.mockResolvedValue({ ok: true, data: { householdId: 'h' } });
    render(<JoinScreen token="bi_x" />);
    await screen.findByRole('heading', { name: 'Join Flat 9' });
    fireEvent.click(screen.getByRole('radio', { name: /not on the list/i }));
    expect(screen.getByRole('button', { name: 'Join Flat 9' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Sam ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join Flat 9' }));
    await waitFor(() => expect(engine.join).toHaveBeenCalledWith('bi_x', { newMemberName: 'Sam' }));
  });

  it('explains an expired link in plain words', async () => {
    engine.peek.mockResolvedValue({ ok: false, reason: 'expired' });
    render(<JoinScreen token="bi_x" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired/i);
    expect(screen.getByRole('link', { name: /go to my ledger/i })).toHaveAttribute('href', '/');
  });

  it('warns before replacing a household that has expenses', async () => {
    seedFlat((s, flat) => spend(s, flat, 400, flat.me));
    engine.peek.mockResolvedValue({ ok: true, data: invite });
    render(<JoinScreen token="bi_x" />);
    await screen.findByRole('heading', { name: 'Join Flat 9' });
    expect(screen.getByText(/swaps the household on this phone \(Flat 4B, 1 expense\)/i)).toBeInTheDocument();
    expect(getSyncConfig()).toBeNull();
  });
});
