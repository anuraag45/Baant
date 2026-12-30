import type { PushPrefs } from '@/lib/server/repo';
import { getSyncConfig } from '@/lib/ledger/sync';
import { getPrefs } from '@/lib/prefs';

/**
 * Browser side of web push: what this phone can do, the permission, the subscription and the
 * per-type preferences. Preferences live on this phone and are sent with the subscription.
 */

export type { PushPrefs };

export type PushState =
  /** This phone is not sharing the household, so there is no server to send from. */
  | 'not-shared'
  /** iPhone in a normal browser tab: push only works from an installed Home Screen app. */
  | 'ios-install'
  | 'unsupported'
  /** The server has no VAPID keys. */
  | 'unavailable'
  | 'denied'
  | 'off'
  | 'on';

export type PushFacts = {
  shared: boolean;
  isIos: boolean;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: NotificationPermission | 'unsupported';
  /** null when the server could not be asked (offline). */
  serverEnabled: boolean | null;
  subscribed: boolean;
};

/** The one place that turns facts about this phone and server into what Settings shows. */
export function pushState(f: PushFacts): PushState {
  if (!f.shared) {
    return 'not-shared';
  }
  if (f.isIos && !f.standalone) {
    return 'ios-install';
  }
  if (!f.hasServiceWorker || !f.hasPushManager || !f.hasNotification) {
    return 'unsupported';
  }
  if (f.serverEnabled === false) {
    return 'unavailable';
  }
  if (f.permission === 'denied') {
    return 'denied';
  }
  return f.subscribed && f.permission === 'granted' ? 'on' : 'off';
}

export const PUSH_KEY = 'baant:push';

type Stored = { prefs: PushPrefs; on: boolean };

function defaults(): PushPrefs {
  return {
    expenses: true,
    settlements: true,
    bills: true,
    owed: true,
    amounts: false,
    lang: getPrefs().nudgeLanguage === 'hinglish' ? 'hinglish' : 'english',
  };
}

function readStored(): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(PUSH_KEY) ?? 'null') as Partial<Stored> | null;
    const base = defaults();
    const p = raw?.prefs ?? ({} as Partial<PushPrefs>);
    return {
      on: raw?.on === true,
      prefs: {
        expenses: p.expenses ?? base.expenses,
        settlements: p.settlements ?? base.settlements,
        bills: p.bills ?? base.bills,
        owed: p.owed ?? base.owed,
        amounts: p.amounts ?? base.amounts,
        lang: p.lang === 'hinglish' || p.lang === 'english' ? p.lang : base.lang,
      },
    };
  } catch {
    return { on: false, prefs: defaults() };
  }
}

function writeStored(next: Stored): void {
  try {
    localStorage.setItem(PUSH_KEY, JSON.stringify(next));
  } catch {
    // Preferences are optional; the subscription still works.
  }
}

export function getPushPrefs(): PushPrefs {
  return readStored().prefs;
}

/** True once this phone has turned notifications on. The app badge is only a fallback when this is false. */
export function pushWasEnabled(): boolean {
  return readStored().on;
}

export function setPushPrefsLocal(change: Partial<PushPrefs>): PushPrefs {
  const stored = readStored();
  const prefs = { ...stored.prefs, ...change };
  writeStored({ ...stored, prefs });
  return prefs;
}

function isIosDevice(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return (await reg?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/** Asks the server whether push is set up, and for its public key. Null when it cannot be reached. */
export async function fetchPushConfig(fetchFn: typeof fetch = fetch): Promise<{ enabled: boolean; publicKey: string | null } | null> {
  try {
    const res = await fetchFn('/api/push/config', { cache: 'no-store' });
    const json = (await res.json()) as { ok: boolean; data?: { enabled: boolean; publicKey: string | null } };
    return res.ok && json.ok && json.data ? json.data : null;
  } catch {
    return null;
  }
}

export async function readPushState(fetchFn: typeof fetch = fetch): Promise<PushState> {
  const shared = getSyncConfig() !== null;
  const hasServiceWorker = 'serviceWorker' in navigator;
  const hasPushManager = typeof window !== 'undefined' && 'PushManager' in window;
  const hasNotification = typeof Notification !== 'undefined';
  const config = shared && hasServiceWorker && hasPushManager && hasNotification ? await fetchPushConfig(fetchFn) : null;
  const subscribed = hasServiceWorker && hasPushManager ? (await currentSubscription()) !== null : false;
  return pushState({
    shared,
    isIos: isIosDevice(),
    standalone: isStandalone(),
    hasServiceWorker,
    hasPushManager,
    hasNotification,
    permission: hasNotification ? Notification.permission : 'unsupported',
    serverEnabled: config ? config.enabled : null,
    subscribed,
  });
}

function keyBytes(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64Url.length / 4) * 4, '=');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function authHeader(): Record<string, string> {
  const config = getSyncConfig();
  return config ? { authorization: `Bearer ${config.deviceToken}`, 'content-type': 'application/json' } : {};
}

async function sendSubscription(sub: PushSubscription, prefs: PushPrefs, fetchFn: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchFn('/api/push/subscribe', {
      method: 'POST',
      headers: authHeader(),
      body: JSON.stringify({ subscription: sub.toJSON(), prefs }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export type EnableResult = { ok: true } | { ok: false; reason: 'denied' | 'dismissed' | 'unavailable' | 'failed' };

/** Must be called from a tap: the permission prompt needs a user gesture. */
export async function enablePush(fetchFn: typeof fetch = fetch): Promise<EnableResult> {
  const config = await fetchPushConfig(fetchFn);
  if (!config?.enabled || !config.publicKey) {
    return { ok: false, reason: config ? 'unavailable' : 'failed' };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, reason: permission === 'denied' ? 'denied' : 'dismissed' };
  }
  try {
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.publicKey) as BufferSource }));
    const prefs = getPushPrefs();
    if (!(await sendSubscription(sub, prefs, fetchFn))) {
      await sub.unsubscribe();
      return { ok: false, reason: 'failed' };
    }
    writeStored({ prefs, on: true });
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function disablePush(fetchFn: typeof fetch = fetch): Promise<void> {
  writeStored({ ...readStored(), on: false });
  try {
    await fetchFn('/api/push/subscribe', { method: 'DELETE', headers: authHeader() });
  } catch {
    // Offline: the subscription is dropped on this phone and pruned by the server when it fails.
  }
  const sub = await currentSubscription();
  await sub?.unsubscribe().catch(() => false);
}

/** Saves preferences here and, when notifications are on, sends them to the server. */
export async function updatePushPrefs(change: Partial<PushPrefs>, fetchFn: typeof fetch = fetch): Promise<PushPrefs> {
  const prefs = setPushPrefsLocal(change);
  if (readStored().on) {
    const sub = await currentSubscription();
    if (sub) {
      await sendSubscription(sub, prefs, fetchFn);
    }
  }
  return prefs;
}
