// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFICATION_COPY, NotificationsSection } from '@/components/NotificationsSection';
import { SyncContext, type SyncContextValue } from '@/components/SyncProvider';
import { setSyncConfig } from '@/lib/ledger/sync';
import { pushState, type PushFacts, type PushPrefs, type PushState } from '@/lib/push/client';

const mocks = vi.hoisted(() => ({
  readPushState: vi.fn(),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
  updatePushPrefs: vi.fn(),
}));

vi.mock('@/lib/push/client', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/push/client')>();
  return { ...actual, ...mocks, getPushPrefs: () => PREFS };
});

const PREFS: PushPrefs = { expenses: true, settlements: true, bills: false, owed: true, amounts: false, lang: 'english' };

const ctx: SyncContextValue = {
  shared: true,
  status: 'synced',
  waiting: 0,
  message: '',
  signedOut: false,
  config: null,
  syncNow: vi.fn(async () => {}),
};

function show() {
  return render(
    <SyncContext.Provider value={ctx}>
      <NotificationsSection />
    </SyncContext.Provider>,
  );
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.updatePushPrefs.mockImplementation(async (change: Partial<PushPrefs>) => ({ ...PREFS, ...change }));
});

const facts: PushFacts = {
  shared: true,
  isIos: false,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: 'default',
  serverEnabled: true,
  subscribed: false,
};

describe('pushState', () => {
  const cases: [string, Partial<PushFacts>, PushState][] = [
    ['not sharing yet', { shared: false }, 'not-shared'],
    ['iPhone in a browser tab', { isIos: true, hasPushManager: false }, 'ios-install'],
    ['iPhone installed to the Home Screen', { isIos: true, standalone: true }, 'off'],
    ['no service worker', { hasServiceWorker: false }, 'unsupported'],
    ['no Notification API', { hasNotification: false, permission: 'unsupported' }, 'unsupported'],
    ['server without keys', { serverEnabled: false }, 'unavailable'],
    ['server unreachable', { serverEnabled: null }, 'off'],
    ['blocked in the browser', { permission: 'denied' }, 'denied'],
    ['allowed but not subscribed', { permission: 'granted' }, 'off'],
    ['subscribed and allowed', { permission: 'granted', subscribed: true }, 'on'],
    ['subscribed but permission revoked', { permission: 'default', subscribed: true }, 'off'],
  ];
  it.each(cases)('%s', (_name, over, expected) => {
    expect(pushState({ ...facts, ...over })).toBe(expected);
  });

  it('reads this phone: an iPhone browser tab needs the installed app', async () => {
    const { readPushState } = await vi.importActual<typeof import('@/lib/push/client')>('@/lib/push/client');
    setSyncConfig({ householdId: 'h', deviceToken: 'bd_x', memberId: 'm', cursor: 0, pushedUpTo: '' });
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    expect(await readPushState(vi.fn())).toBe('ios-install');
    vi.restoreAllMocks();
    setSyncConfig(null);
    expect(await readPushState(vi.fn())).toBe('not-shared');
  });

  it('this test browser has no push support', async () => {
    const { readPushState } = await vi.importActual<typeof import('@/lib/push/client')>('@/lib/push/client');
    setSyncConfig({ householdId: 'h', deviceToken: 'bd_x', memberId: 'm', cursor: 0, pushedUpTo: '' });
    expect(await readPushState(vi.fn())).toBe('unsupported');
    setSyncConfig(null);
  });
});

describe('copy', () => {
  it('has a message for every state and no em dashes', () => {
    for (const text of Object.values(NOTIFICATION_COPY)) {
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toContain('—');
    }
  });
});

describe('NotificationsSection', () => {
  afterEach(() => setSyncConfig(null));

  it.each(['not-shared', 'ios-install', 'unsupported', 'unavailable', 'denied'] as PushState[])(
    'explains %s and disables the switch',
    async (state) => {
      mocks.readPushState.mockResolvedValue(state);
      show();
      expect(await screen.findByRole('status')).toHaveTextContent(NOTIFICATION_COPY[state]);
      expect(screen.getByRole('switch')).toBeDisabled();
      expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByText('New expenses')).toBeNull();
    },
  );

  it('turns on from off and shows the preferences', async () => {
    mocks.readPushState.mockResolvedValueOnce('off').mockResolvedValue('on');
    mocks.enablePush.mockResolvedValue({ ok: true });
    show();
    const toggle = await screen.findByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true'));
    expect(mocks.enablePush).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/New expenses/)).toBeChecked();
    expect(screen.getByLabelText(/Bills due soon/)).not.toBeChecked();
    expect(screen.getByLabelText(/Show amounts/)).not.toBeChecked();
  });

  it('says what happened when the person dismisses the prompt', async () => {
    mocks.readPushState.mockResolvedValue('off');
    mocks.enablePush.mockResolvedValue({ ok: false, reason: 'dismissed' });
    show();
    fireEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByRole('alert')).toHaveTextContent('No problem. Turn it on whenever you like.');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  it('turns off', async () => {
    mocks.readPushState.mockResolvedValueOnce('on').mockResolvedValue('off');
    show();
    fireEvent.click(await screen.findByRole('switch'));
    await waitFor(() => expect(mocks.disablePush).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false'));
  });

  it('saves a preference and the notification language', async () => {
    mocks.readPushState.mockResolvedValue('on');
    show();
    fireEvent.click(await screen.findByLabelText(/Show amounts/));
    await waitFor(() => expect(mocks.updatePushPrefs).toHaveBeenCalledWith({ amounts: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Hinglish' }));
    await waitFor(() => expect(mocks.updatePushPrefs).toHaveBeenCalledWith({ lang: 'hinglish' }));
    expect(screen.getByRole('button', { name: 'Hinglish' })).toHaveAttribute('aria-pressed', 'true');
  });
});
