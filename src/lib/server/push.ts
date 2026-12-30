import { formatMoney } from '@/lib/core/money';
import { daysBetween } from '@/lib/core/dates';
import type { Expense, LedgerRecords, LedgerState, Member, Settlement } from '@/lib/ledger/model';
import { netBalances } from '@/lib/ledger/selectors';
import { owesSinceDays } from '@/lib/core/reminders';
import type { LedgerRepo, PushPrefs, PushSubscriptionRow } from './repo';

/**
 * Web push for Baant. Everything here is a silent no-op when the VAPID keys are not set, and the
 * network call goes through an injected transport so tests never touch the network.
 * The VAPID private key is read only from the environment and is never logged or returned.
 */

export type PushPayload = { title: string; body: string; url: string; tag: string };

export type PushTarget = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Sends one encrypted message. Rejects with an error carrying `statusCode` when the push service says no. */
export type PushTransport = (target: PushTarget, payload: string) => Promise<void>;

export type Vapid = { publicKey: string; privateKey: string; subject: string };

export type PushDeps = { transport: PushTransport; publicKey: string };

export const DEFAULT_PUSH_PREFS: PushPrefs = {
  expenses: true,
  settlements: true,
  bills: true,
  owed: true,
  amounts: false,
  lang: 'english',
};

/** All three variables are needed. Anything less means push is off. */
export function vapidFromEnv(env: Record<string, string | undefined> = process.env): Vapid | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  // Real P-256 keys in base64url (65 and 32 bytes). Placeholders from .env.example do not pass.
  if (
    !publicKey ||
    !privateKey ||
    !subject ||
    !/^[A-Za-z0-9_-]{87}$/.test(publicKey) ||
    !/^[A-Za-z0-9_-]{43}$/.test(privateKey) ||
    !/^(mailto:|https:\/\/)/.test(subject)
  ) {
    return null;
  }
  return { publicKey, privateKey, subject };
}

/** The real transport (web-push library). Loaded on first use so apps without push never import it. */
export function webPushTransport(vapid: Vapid): PushTransport {
  return async (target, payload) => {
    const mod = await import('web-push');
    const webpush = mod.default ?? mod;
    await webpush.sendNotification(target, payload, {
      vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 60 * 60 * 24,
      timeout: 10_000,
    });
  };
}

/** Push settings for this server, or null when push is not configured. */
export function pushFromEnv(env: Record<string, string | undefined> = process.env): PushDeps | null {
  const vapid = vapidFromEnv(env);
  return vapid ? { transport: webPushTransport(vapid), publicKey: vapid.publicKey } : null;
}

/** Only real browser push services are accepted, so the server never posts to an address a client invents. */
export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    host === 'fcm.googleapis.com' ||
    host === 'android.googleapis.com' ||
    host === 'push.services.mozilla.com' ||
    host.endsWith('.push.services.mozilla.com') ||
    host.endsWith('.push.apple.com') ||
    host.endsWith('.notify.windows.com')
  );
}

/**
 * The browser's subscription keys, as web-push checks them before it encrypts: the public key is
 * 65 bytes and the auth secret at least 16 bytes, both base64url. A pair that fails this can never
 * be sent to, and web-push reports it as a plain error with no status code.
 */
export function validPushKeys(p256dh: string, auth: string): boolean {
  const base64url = /^[A-Za-z0-9_-]+$/;
  return (
    base64url.test(p256dh) &&
    base64url.test(auth) &&
    Buffer.from(p256dh, 'base64url').length === 65 &&
    Buffer.from(auth, 'base64url').length >= 16
  );
}

export function isGone(error: unknown): boolean {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return status === 404 || status === 410;
}

// ---------- copy ----------

type Look = Pick<PushPrefs, 'lang' | 'amounts'>;

function clip(text: string, max = 60): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function amountSuffix(look: Look, paise: number): string {
  return look.amounts ? ` (${formatMoney(paise)})` : '';
}

export function expensePayload(
  look: Look,
  o: { household: string; actor: string; note: string; paise: number },
): PushPayload {
  const hi = look.lang === 'hinglish';
  const note = clip(o.note);
  return {
    title: o.household,
    body: hi
      ? `${o.actor} ne ${note} add kiya${amountSuffix(look, o.paise)}`
      : `${o.actor} added ${note}${amountSuffix(look, o.paise)}`,
    url: '/activity',
    tag: 'expense',
  };
}

export function expensesPayload(look: Look, o: { household: string; actor: string; count: number }): PushPayload {
  const hi = look.lang === 'hinglish';
  return {
    title: o.household,
    body: hi ? `${o.actor} ne ${o.count} kharche add kiye` : `${o.actor} added ${o.count} expenses`,
    url: '/activity',
    tag: 'expense',
  };
}

/** `toYou` is true when the actor says they paid the person who gets this message. */
export function settlementPayload(
  look: Look,
  o: { household: string; actor: string; toYou: boolean; paise: number },
): PushPayload {
  const hi = look.lang === 'hinglish';
  const amount = amountSuffix(look, o.paise);
  let body: string;
  if (hi) {
    body = o.toYou ? `${o.actor} ne aapko payment kiya${amount}` : `${o.actor} ne note kiya ki aapne unhe pay kiya${amount}`;
  } else {
    body = o.toYou ? `${o.actor} marked a payment to you${amount}` : `${o.actor} marked that you paid them${amount}`;
  }
  return { title: o.household, body, url: '/activity', tag: 'settlement' };
}

export function billPayload(
  look: Look,
  o: { household: string; name: string; daysUntil: number; paise: number },
): PushPayload {
  const hi = look.lang === 'hinglish';
  const name = clip(o.name, 40);
  const d = o.daysUntil;
  let when: string;
  if (hi) {
    when = d < 0 ? 'ka due date nikal gaya' : d === 0 ? 'aaj due hai' : d === 1 ? 'kal due hai' : `${d} din mein due hai`;
  } else {
    when = d < 0 ? 'is overdue' : d === 0 ? 'is due today' : d === 1 ? 'is due tomorrow' : `is due in ${d} days`;
  }
  return {
    title: o.household,
    body: `${name} ${when}${amountSuffix(look, o.paise)}`,
    url: '/bills',
    tag: 'bill',
  };
}

export function owedPayload(look: Look, o: { household: string; paise: number; days: number }): PushPayload {
  const hi = look.lang === 'hinglish';
  let body: string;
  if (look.amounts) {
    body = hi
      ? `Aapke ${formatMoney(o.paise)} baaki hain, ${o.days} din se. Settle kar lo.`
      : `You owe ${formatMoney(o.paise)}, pending for ${o.days} days. Settle up when you can.`;
  } else {
    body = hi ? 'Aapke kuch paise baaki hain. Settle kar lo.' : 'You have money to settle here. Settle up when you can.';
  }
  return { title: o.household, body, url: '/', tag: 'owed' };
}

// ---------- sending ----------

export type DeliverResult = { sent: number; pruned: number; failed: number };

/** Sends to each subscription. A 404 or 410 means the phone is gone, so the subscription is deleted. */
export async function deliver(
  repo: LedgerRepo,
  transport: PushTransport,
  jobs: { sub: PushSubscriptionRow; payload: PushPayload }[],
): Promise<DeliverResult> {
  const result: DeliverResult = { sent: 0, pruned: 0, failed: 0 };
  await Promise.all(
    jobs.map(async ({ sub, payload }) => {
      if (!validPushKeys(sub.p256dh, sub.auth)) {
        // Never sendable, and it would fail the same way on every run, so forget it.
        await repo.removePushSubscriptionByEndpoint(sub.endpoint);
        result.pruned += 1;
        return;
      }
      try {
        await transport({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload));
        result.sent += 1;
      } catch (error) {
        if (isGone(error)) {
          await repo.removePushSubscriptionByEndpoint(sub.endpoint);
          result.pruned += 1;
        } else {
          result.failed += 1;
        }
      }
    }),
  );
  return result;
}

export type Actor = { deviceId: string; memberId: string | null };

function nameOf(members: Member[], id: string | null): string {
  return members.find((m) => m.id === id)?.name ?? 'Someone';
}

/**
 * Tells flatmates about records a device just pushed: a new expense that involves them, or a
 * payment recorded to or from them. The device that pushed (and its person) is never notified.
 * `before` is what the server held before this push, so edits and re-sends are not "new".
 */
export async function notifyPushed(args: {
  repo: LedgerRepo;
  transport: PushTransport;
  householdId: string;
  actor: Actor;
  before: LedgerRecords;
  pushed: LedgerRecords;
}): Promise<DeliverResult> {
  const { repo, transport, householdId, actor, before, pushed } = args;
  const known = new Set([...before.expenses, ...before.settlements].map((r) => r.id));
  const newExpenses = pushed.expenses.filter((e) => !e.deletedAt && e.source !== 'recurring' && !known.has(e.id));
  const newSettlements = pushed.settlements.filter((s) => !s.deletedAt && !known.has(s.id));
  if (newExpenses.length === 0 && newSettlements.length === 0) {
    return { sent: 0, pruned: 0, failed: 0 };
  }
  const subs = (await repo.listPushSubscriptions(householdId)).filter(
    (s) => s.deviceId !== actor.deviceId && (actor.memberId === null || s.memberId !== actor.memberId),
  );
  if (subs.length === 0) {
    return { sent: 0, pruned: 0, failed: 0 };
  }
  const members = [...before.members, ...pushed.members];
  const household = (pushed.households[0] ?? before.households[0])?.name ?? 'Baant';
  const actorName = nameOf(members, actor.memberId);

  const involved = (e: Expense): Set<string> =>
    new Set([e.paidBy, ...e.shares.filter((s) => s.paise > 0).map((s) => s.memberId)]);
  const parties = (s: Settlement): string[] => [s.from, s.to];

  const jobs: { sub: PushSubscriptionRow; payload: PushPayload }[] = [];
  for (const sub of subs) {
    if (sub.memberId === null) {
      continue;
    }
    const me = sub.memberId;
    if (sub.prefs.expenses) {
      const mine = newExpenses.filter((e) => involved(e).has(me));
      if (mine.length === 1 && mine[0]) {
        jobs.push({
          sub,
          payload: expensePayload(sub.prefs, { household, actor: actorName, note: mine[0].note, paise: mine[0].amountPaise }),
        });
      } else if (mine.length > 1) {
        jobs.push({ sub, payload: expensesPayload(sub.prefs, { household, actor: actorName, count: mine.length }) });
      }
    }
    if (sub.prefs.settlements) {
      for (const s of newSettlements.filter((x) => parties(x).includes(me))) {
        jobs.push({
          sub,
          payload: settlementPayload(sub.prefs, { household, actor: actorName, toYou: s.to === me, paise: s.paise }),
        });
      }
    }
  }
  return deliver(repo, transport, jobs);
}

// ---------- reminders (cron) ----------

export const BILL_WINDOW_DAYS = 2;
export const OWED_AFTER_DAYS = 7;
/** Below this (one rupee) a balance is not worth a notification. */
const OWED_MIN_PAISE = 100;

/** India's calendar day for an instant, since Baant's households are Indian and bills fall on local days. */
export function istDay(nowIso: string): string {
  return new Date(Date.parse(nowIso) + 330 * 60_000).toISOString().slice(0, 10);
}

export type ReminderResult = { households: number; sent: number; pruned: number; skipped: number; failed: number };

/**
 * Bills due within 2 days and balances owed for 7 or more days. Each reminder is claimed in the
 * repo first, so it goes out once per window (a bill's due date, or a calendar week) per phone,
 * even if the job runs twice or overlaps. A claim is released when the send fails, so it is retried.
 */
export async function runReminders(repo: LedgerRepo, transport: PushTransport, now: string): Promise<ReminderResult> {
  const out: ReminderResult = { households: 0, sent: 0, pruned: 0, skipped: 0, failed: 0 };
  const today = istDay(now);
  const week = Math.floor(daysBetween('1970-01-01', today) / 7);
  for (const householdId of await repo.listPushHouseholds()) {
    const subs = await repo.listPushSubscriptions(householdId);
    if (subs.length === 0) {
      continue;
    }
    out.households += 1;
    const { records } = await repo.getRecords(householdId, 0);
    const state: LedgerState = { ...records, version: 1, deviceMemberId: null };
    const household = records.households[0]?.name ?? 'Baant';
    const net = netBalances(state, householdId);

    const send = async (sub: PushSubscriptionRow, key: string, payload: PushPayload) => {
      if (!(await repo.claimReminder(householdId, key, now))) {
        out.skipped += 1;
        return;
      }
      const r = await deliver(repo, transport, [{ sub, payload }]);
      out.sent += r.sent;
      out.pruned += r.pruned;
      out.failed += r.failed;
      if (r.failed > 0) {
        // A transient failure (5xx, timeout) must not use up the reminder: the next run retries it.
        await repo.releaseReminder(householdId, key);
      }
    };

    const bills = records.recurring
      .filter((r) => !r.deletedAt)
      .map((r) => ({ r, daysUntil: daysBetween(today, r.nextDue) }))
      .filter((b) => b.daysUntil <= BILL_WINDOW_DAYS)
      .sort((a, b) => a.daysUntil - b.daysUntil || a.r.id.localeCompare(b.r.id));

    for (const sub of subs) {
      if (sub.prefs.bills) {
        for (const { r, daysUntil } of bills) {
          await send(
            sub,
            `bill:${r.id}:${r.nextDue}:${sub.deviceId}`,
            billPayload(sub.prefs, { household, name: r.name, daysUntil, paise: r.amountPaise }),
          );
        }
      }
      if (sub.prefs.owed && sub.memberId !== null) {
        const owes = -(net[sub.memberId] ?? 0);
        const days = owesSinceDays(records, sub.memberId, today);
        if (owes >= OWED_MIN_PAISE && days !== null && days >= OWED_AFTER_DAYS) {
          await send(sub, `owe:${sub.deviceId}:w${week}`, owedPayload(sub.prefs, { household, paise: owes, days }));
        }
      }
    }
  }
  return out;
}
