import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Recurring } from '@/lib/ledger/model';
import { owesSinceDays } from '@/lib/core/reminders';
import { FileRepo } from './fileRepo';
import {
  handleCreateHousehold,
  handleCreateInvite,
  handleCronReminders,
  handlePushConfig,
  handlePushSubscribe,
  handlePushUnsubscribe,
  handleRedeem,
  handleSync,
  type Deps,
} from './handlers';
import {
  billPayload,
  expensePayload,
  expensesPayload,
  isPushEndpoint,
  owedPayload,
  pushFromEnv,
  settlementPayload,
  validPushKeys,
  vapidFromEnv,
  type PushTarget,
  type PushTransport,
} from './push';
import type { PushPrefs } from './repo';
import { T0, at, expense, house, member, records } from './testkit';

const bearer = (token: string) => `Bearer ${token}`;
const PUB = 'B' + 'a'.repeat(86);
const PRIV = 'b'.repeat(43);
const ENDPOINT_A = 'https://fcm.googleapis.com/fcm/send/aaa';
const ENDPOINT_B = 'https://updates.push.services.mozilla.com/wpush/v2/bbb';
const prefs: PushPrefs = { expenses: true, settlements: true, bills: true, owed: true, amounts: false, lang: 'english' };

// Shaped like a real browser subscription: a 65 byte public key and a 16 byte auth secret.
const KEYS = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') };

type Sent = { target: PushTarget; payload: { title: string; body: string; url: string; tag: string } };

let dir: string;
let deps: Deps;
let sent: Sent[];
let failWith: Record<string, number>;
let a: string;
let b: string;

const transport: PushTransport = async (target, payload) => {
  const status = failWith[target.endpoint];
  if (status) {
    throw Object.assign(new Error('push service said no'), { statusCode: status });
  }
  sent.push({ target, payload: JSON.parse(payload) as Sent['payload'] });
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-push-'));
  sent = [];
  failWith = {};
  deps = { repo: new FileRepo(dir), now: () => T0, push: { transport, publicKey: 'public-key' }, cronSecret: 's3cret' };
  const made = await handleCreateHousehold({ householdId: 'h1', name: 'Flat 4B', memberId: 'm1' }, deps);
  if (!made.body.ok) {
    throw new Error('create failed');
  }
  a = made.body.data.deviceToken;
  const invite = await handleCreateInvite(bearer(a), {}, deps);
  if (!invite.body.ok) {
    throw new Error('invite failed');
  }
  const joined = await handleRedeem({ token: invite.body.data.inviteToken, memberId: undefined, newMemberName: 'Riya' }, deps);
  if (!joined.body.ok) {
    throw new Error('redeem failed');
  }
  b = joined.body.data.deviceToken;
  // Riya joined as a new member, so the household has Aman (m1) and her generated id.
  const pull = await handleSync(bearer(a), {}, deps);
  if (!pull.body.ok) {
    throw new Error('sync failed');
  }
  await handleSync(bearer(a), { records: records({ households: [house()], members: [member('m1', 'Aman')] }) }, deps);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function riyaId(): Promise<string> {
  const pull = await handleSync(bearer(a), {}, deps);
  if (!pull.body.ok) {
    throw new Error('sync failed');
  }
  return pull.body.data.records.members.find((m) => m.name === 'Riya')!.id;
}

async function subscribeBoth(over: Partial<typeof prefs> = {}) {
  const keys = KEYS;
  expect((await handlePushSubscribe(bearer(a), { subscription: { endpoint: ENDPOINT_A, keys }, prefs }, deps)).status).toBe(200);
  expect(
    (await handlePushSubscribe(bearer(b), { subscription: { endpoint: ENDPOINT_B, keys }, prefs: { ...prefs, ...over } }, deps)).status,
  ).toBe(200);
}

function split(id: string, amount: number, riya: string, extra = {}) {
  const half = amount / 2;
  return expense(id, amount, at(5), {
    shares: [
      { memberId: 'm1', paise: amount - half },
      { memberId: riya, paise: half },
    ],
    ...extra,
  });
}

describe('push messages', () => {
  it('writes short English and Hinglish copy and hides amounts unless asked', () => {
    const o = { household: 'Flat 4B', actor: 'Aman', note: 'Groceries', paise: 125_000 };
    expect(expensePayload({ lang: 'english', amounts: false }, o).body).toBe('Aman added Groceries');
    expect(expensePayload({ lang: 'english', amounts: true }, o).body).toBe('Aman added Groceries (₹1,250)');
    expect(expensePayload({ lang: 'hinglish', amounts: false }, o).body).toBe('Aman ne Groceries add kiya');
    expect(expensesPayload({ lang: 'english', amounts: false }, { household: 'F', actor: 'Aman', count: 4 }).body).toBe(
      'Aman added 4 expenses',
    );
    expect(settlementPayload({ lang: 'english', amounts: false }, { household: 'F', actor: 'Aman', toYou: true, paise: 5000 }).body).toBe(
      'Aman marked a payment to you',
    );
    expect(settlementPayload({ lang: 'hinglish', amounts: false }, { household: 'F', actor: 'Aman', toYou: false, paise: 5000 }).body).toContain('aapne unhe pay kiya');
    const bill = { household: 'F', name: 'Rent', paise: 2_000_000 };
    expect(billPayload({ lang: 'english', amounts: false }, { ...bill, daysUntil: 0 }).body).toBe('Rent is due today');
    expect(billPayload({ lang: 'english', amounts: false }, { ...bill, daysUntil: 2 }).body).toBe('Rent is due in 2 days');
    expect(billPayload({ lang: 'english', amounts: false }, { ...bill, daysUntil: -1 }).body).toBe('Rent is overdue');
    expect(billPayload({ lang: 'hinglish', amounts: false }, { ...bill, daysUntil: 1 }).body).toBe('Rent kal due hai');
    expect(owedPayload({ lang: 'english', amounts: false }, { household: 'F', paise: 50_000, days: 9 }).body).not.toContain('₹');
    expect(owedPayload({ lang: 'english', amounts: true }, { household: 'F', paise: 50_000, days: 9 }).body).toContain('₹500');
    for (const p of [expensePayload({ lang: 'hinglish', amounts: true }, o), owedPayload({ lang: 'hinglish', amounts: true }, { household: 'F', paise: 1, days: 8 })]) {
      expect(JSON.stringify(p)).not.toContain('—');
    }
  });

  it('trims long notes', () => {
    const p = expensePayload({ lang: 'english', amounts: false }, { household: 'F', actor: 'A', note: 'x'.repeat(300), paise: 1 });
    expect(p.body.length).toBeLessThan(80);
  });
});

describe('endpoints and keys', () => {
  it('accepts only real push services over https', () => {
    expect(isPushEndpoint(ENDPOINT_A)).toBe(true);
    expect(isPushEndpoint(ENDPOINT_B)).toBe(true);
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/x', 'https://u:p@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'nope']) {
      expect(isPushEndpoint(bad), bad).toBe(false);
    }
  });

  it('needs all three VAPID variables and a mailto or https subject', () => {
    expect(vapidFromEnv({})).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV })).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV, VAPID_SUBJECT: 'not-a-subject' })).toBeNull();
    expect(vapidFromEnv({ VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV, VAPID_SUBJECT: 'mailto:me@example.com' })).toEqual({
      publicKey: PUB,
      privateKey: PRIV,
      subject: 'mailto:me@example.com',
    });
    // Placeholders copied from .env.example must not switch push on.
    expect(
      vapidFromEnv({ VAPID_PUBLIC_KEY: 'your-vapid-public-key-here', VAPID_PRIVATE_KEY: 'your-vapid-private-key-here', VAPID_SUBJECT: 'mailto:you@example.com' }),
    ).toBeNull();
    expect(pushFromEnv({})).toBeNull();
  });

  it('serves only the public key', () => {
    const reply = handlePushConfig(deps);
    expect(reply.body).toEqual({ ok: true, data: { enabled: true, publicKey: 'public-key' } });
    expect(handlePushConfig({ repo: deps.repo }).body).toEqual({ ok: true, data: { enabled: false, publicKey: null } });
  });
});

describe('subscribe', () => {
  const keys = KEYS;

  it('needs a device token, a push service endpoint and configured keys', async () => {
    expect((await handlePushSubscribe(null, { subscription: { endpoint: ENDPOINT_A, keys } }, deps)).status).toBe(401);
    expect((await handlePushSubscribe(bearer(a), { subscription: { endpoint: 'https://evil.example/x', keys } }, deps)).status).toBe(400);
    expect((await handlePushSubscribe(bearer(a), { subscription: { endpoint: ENDPOINT_A } }, deps)).status).toBe(400);
    const off = { ...deps, push: null };
    expect((await handlePushSubscribe(bearer(a), { subscription: { endpoint: ENDPOINT_A, keys } }, off)).status).toBe(503);
  });

  it('refuses keys web-push could never encrypt for', async () => {
    const bad = [
      { p256dh: 'p', auth: 'a' },
      { p256dh: KEYS.p256dh, auth: 'short' },
      { p256dh: KEYS.auth, auth: KEYS.auth },
      { p256dh: KEYS.p256dh + '!', auth: KEYS.auth },
    ];
    for (const keys of bad) {
      expect((await handlePushSubscribe(bearer(a), { subscription: { endpoint: ENDPOINT_A, keys } }, deps)).status).toBe(400);
    }
    expect(await deps.repo.listPushSubscriptions('h1')).toEqual([]);
    expect(validPushKeys(KEYS.p256dh, KEYS.auth)).toBe(true);
  });

  it('stores the subscription with defaults and removes it', async () => {
    const reply = await handlePushSubscribe(bearer(a), { subscription: { endpoint: ENDPOINT_A, keys } }, deps);
    expect(reply.body).toEqual({ ok: true, data: { subscribed: true } });
    expect(await deps.repo.listPushSubscriptions('h1')).toMatchObject([{ memberId: 'm1', prefs }]);
    expect((await handlePushUnsubscribe(bearer(a), deps)).status).toBe(200);
    expect(await deps.repo.listPushSubscriptions('h1')).toEqual([]);
    expect((await handlePushUnsubscribe(null, deps)).status).toBe(401);
  });
});

describe('triggers from sync', () => {
  it('sends one push to the other phone for a new expense and none to the sender', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya, { note: 'Veggies' })] }) }, deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target.endpoint).toBe(ENDPOINT_B);
    expect(sent[0]?.payload).toEqual({ title: 'Flat 4B', body: 'Aman added Veggies', url: '/activity', tag: 'expense' });
  });

  it('does not send again for the same expense, an edit, a delete or an expense that is not about the person', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const e = split('e1', 40_000, riya);
    await handleSync(bearer(a), { records: records({ expenses: [e] }) }, deps);
    await handleSync(bearer(a), { records: records({ expenses: [e] }) }, deps);
    await handleSync(bearer(a), { records: records({ expenses: [{ ...e, note: 'edited', updatedAt: at(9) }] }) }, deps);
    await handleSync(bearer(a), { records: records({ expenses: [{ ...e, deletedAt: at(10), updatedAt: at(10) }] }) }, deps);
    const solo = expense('e2', 1000, at(11), { shares: [{ memberId: 'm1', paise: 1000 }] });
    await handleSync(bearer(a), { records: records({ expenses: [solo] }) }, deps);
    expect(sent).toHaveLength(1);
  });

  it('sums up a batch into one push per person', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const batch = ['e1', 'e2', 'e3', 'e4'].map((id) => split(id, 10_000, riya));
    await handleSync(bearer(a), { records: records({ expenses: batch }) }, deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload.body).toBe('Aman added 4 expenses');
  });

  it('respects the type switches, amounts and language', async () => {
    const riya = await riyaId();
    await subscribeBoth({ expenses: false });
    await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, deps);
    expect(sent).toHaveLength(0);
    await subscribeBoth({ amounts: true, lang: 'hinglish' });
    await handleSync(bearer(a), { records: records({ expenses: [split('e2', 40_000, riya, { note: 'Doodh' })] }) }, deps);
    expect(sent.map((s) => s.payload.body)).toEqual(['Aman ne Doodh add kiya (₹400)']);
  });

  it('tells the other person about a settlement and not the one who recorded it', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const settlement = { id: 's1', householdId: 'h1', from: 'm1', to: riya, paise: 10_000, date: '2025-06-01', method: 'upi' as const, createdAt: at(5), updatedAt: at(5) };
    await handleSync(bearer(a), { records: records({ settlements: [settlement] }) }, deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target.endpoint).toBe(ENDPOINT_B);
    expect(sent[0]?.payload.body).toBe('Aman marked a payment to you');
    expect(sent[0]?.payload.tag).toBe('settlement');
  });

  it('drops a subscription when the push service answers 410 or 404', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    failWith[ENDPOINT_B] = 410;
    await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, deps);
    expect((await deps.repo.listPushSubscriptions('h1')).map((s) => s.endpoint)).toEqual([ENDPOINT_A]);
    await subscribeBoth();
    failWith[ENDPOINT_B] = 404;
    await handleSync(bearer(a), { records: records({ expenses: [split('e2', 40_000, riya)] }) }, deps);
    expect((await deps.repo.listPushSubscriptions('h1')).map((s) => s.endpoint)).toEqual([ENDPOINT_A]);
  });

  it('keeps the subscription and the sync when the push service has a temporary error', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    failWith[ENDPOINT_B] = 503;
    const reply = await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, deps);
    expect(reply.status).toBe(200);
    expect(await deps.repo.listPushSubscriptions('h1')).toHaveLength(2);
  });

  it('does not make the sync wait for the push services when it can defer the sending', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const tasks: (() => Promise<void>)[] = [];
    const later: Deps = { ...deps, defer: (task) => void tasks.push(task) };
    const reply = await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, later);
    expect(reply.status).toBe(200);
    expect(sent).toHaveLength(0);
    expect(tasks).toHaveLength(1);
    await tasks[0]!();
    expect(sent.map((s) => s.target.endpoint)).toEqual([ENDPOINT_B]);
  });

  it('a failing deferred send throws nowhere', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const tasks: (() => Promise<void>)[] = [];
    const later: Deps = { ...deps, defer: (task) => void tasks.push(task) };
    failWith[ENDPOINT_B] = 503;
    await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, later);
    await expect(tasks[0]!()).resolves.toBeUndefined();
  });

  it('forgets a stored subscription with unusable keys instead of failing on it every time', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const deviceB = (await deps.repo.listPushSubscriptions('h1')).find((s) => s.endpoint === ENDPOINT_B)!.deviceId;
    // A row from before keys were checked.
    await deps.repo.savePushSubscription({ deviceId: deviceB, endpoint: ENDPOINT_B, p256dh: 'junk', auth: 'junk', prefs, now: T0 });
    await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, deps);
    expect(sent).toHaveLength(0);
    expect((await deps.repo.listPushSubscriptions('h1')).map((s) => s.endpoint)).toEqual([ENDPOINT_A]);
  });

  it('does nothing and never reads subscriptions when push is not configured', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const off: Deps = { ...deps, push: null };
    const reply = await handleSync(bearer(a), { records: records({ expenses: [split('e1', 40_000, riya)] }) }, off);
    expect(reply.status).toBe(200);
    expect(sent).toHaveLength(0);
  });
});

describe('reminders job', () => {
  const rent: Recurring = {
    id: 'r1',
    householdId: 'h1',
    name: 'Rent',
    amountPaise: 2_000_000,
    anchorDay: 3,
    nextDue: '2025-06-03',
    interval: 'monthly',
    paidBy: 'm1',
    split: { mode: 'equal', memberIds: [] },
    categoryId: 'rent',
    createdAt: T0,
    updatedAt: T0,
  };

  it('rejects a missing, wrong or unset secret', async () => {
    expect((await handleCronReminders(null, deps)).status).toBe(401);
    expect((await handleCronReminders('Bearer nope', deps)).status).toBe(401);
    expect((await handleCronReminders('s3cret', deps)).status).toBe(401);
    expect((await handleCronReminders('Bearer s3cret', { ...deps, cronSecret: null })).status).toBe(401);
    expect((await handleCronReminders('Bearer ', { ...deps, cronSecret: '' })).status).toBe(401);
    expect((await handleCronReminders('Bearer s3cret', deps)).status).toBe(200);
  });

  it('is a quiet no-op without VAPID keys', async () => {
    await subscribeBoth();
    const reply = await handleCronReminders('Bearer s3cret', { ...deps, push: null });
    expect(reply.body).toEqual({ ok: true, data: { households: 0, sent: 0, pruned: 0, skipped: 0, failed: 0 } });
    expect(sent).toHaveLength(0);
  });

  it('sends a due bill to every phone once, then nothing until the next due date', async () => {
    await subscribeBoth();
    await handleSync(bearer(a), { records: records({ recurring: [rent] }) }, deps);
    const first = await handleCronReminders('Bearer s3cret', deps);
    expect(first.body).toMatchObject({ ok: true, data: { sent: 2, skipped: 0 } });
    expect(sent.map((s) => s.payload.body)).toEqual(['Rent is due in 2 days', 'Rent is due in 2 days']);
    expect(sent.every((s) => s.payload.url === '/bills')).toBe(true);
    sent.length = 0;
    const again = await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(60) });
    expect(again.body).toMatchObject({ ok: true, data: { sent: 0, skipped: 2 } });
    expect(sent).toHaveLength(0);
    const next = { ...rent, nextDue: '2025-07-03', updatedAt: at(70) };
    await handleSync(bearer(a), { records: records({ recurring: [next] }) }, { ...deps, now: () => at(70) });
    await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(24 * 60 * 31) });
    expect(sent).toHaveLength(2);
  });

  it('ignores bills that are not due soon, removed bills and phones that turned bills off', async () => {
    await subscribeBoth({ bills: false });
    const later = { ...rent, id: 'r2', nextDue: '2025-06-20' };
    const gone = { ...rent, id: 'r3', deletedAt: at(1), updatedAt: at(1) };
    await handleSync(bearer(a), { records: records({ recurring: [later, gone] }) }, deps);
    await handleCronReminders('Bearer s3cret', deps);
    expect(sent).toHaveLength(0);
  });

  it('nudges only the person who has owed for 7 or more days, once a week', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    const old = split('old', 40_000, riya, { date: '2025-05-20' });
    await handleSync(bearer(a), { records: records({ expenses: [old] }) }, deps);
    sent.length = 0;
    await handleCronReminders('Bearer s3cret', deps);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.target.endpoint).toBe(ENDPOINT_B);
    expect(sent[0]?.payload.tag).toBe('owed');
    expect(sent[0]?.payload.body).not.toContain('₹');
    sent.length = 0;
    await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(24 * 60) });
    expect(sent).toHaveLength(0);
    await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(8 * 24 * 60) });
    expect(sent).toHaveLength(1);
  });

  it('does not nudge a fresh balance or a settled one', async () => {
    const riya = await riyaId();
    await subscribeBoth();
    await handleSync(bearer(a), { records: records({ expenses: [split('new', 40_000, riya, { date: '2025-05-30' })] }) }, deps);
    sent.length = 0;
    await handleCronReminders('Bearer s3cret', deps);
    expect(sent).toHaveLength(0);
    const paid = { id: 's1', householdId: 'h1', from: riya, to: 'm1', paise: 20_000, date: '2025-05-31', method: 'upi' as const, createdAt: at(1), updatedAt: at(1) };
    await handleSync(bearer(b), { records: records({ settlements: [paid] }) }, deps);
    sent.length = 0;
    await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(10 * 24 * 60) });
    expect(sent).toHaveLength(0);
  });

  it('drops dead subscriptions found by the job', async () => {
    await subscribeBoth();
    await handleSync(bearer(a), { records: records({ recurring: [rent] }) }, deps);
    failWith[ENDPOINT_A] = 410;
    const reply = await handleCronReminders('Bearer s3cret', deps);
    expect(reply.body).toMatchObject({ ok: true, data: { sent: 1, pruned: 1 } });
    expect((await deps.repo.listPushSubscriptions('h1')).map((s) => s.endpoint)).toEqual([ENDPOINT_B]);
  });

  it('retries a reminder whose send failed with a server error on the next run', async () => {
    await subscribeBoth();
    await handleSync(bearer(a), { records: records({ recurring: [rent] }) }, deps);
    failWith[ENDPOINT_A] = 503;
    const first = await handleCronReminders('Bearer s3cret', deps);
    expect(first.body).toMatchObject({ ok: true, data: { sent: 1, failed: 1, skipped: 0 } });
    // The phone with the working push service is not sent the same bill again.
    delete failWith[ENDPOINT_A];
    sent.length = 0;
    const second = await handleCronReminders('Bearer s3cret', { ...deps, now: () => at(60) });
    expect(second.body).toMatchObject({ ok: true, data: { sent: 1, failed: 0, skipped: 1 } });
    expect(sent.map((x) => x.target.endpoint)).toEqual([ENDPOINT_A]);
    // The phone that failed keeps its subscription.
    expect((await deps.repo.listPushSubscriptions('h1')).map((x) => x.endpoint).sort()).toEqual([ENDPOINT_A, ENDPOINT_B].sort());
  });

  it('counts owed days from the oldest unpaid share after the last payment', () => {
    const e = (id: string, date: string, paidBy = 'm1') =>
      expense(id, 1000, at(1), { date, paidBy, shares: [{ memberId: 'm1', paise: 500 }, { memberId: 'm2', paise: 500 }] });
    const base = { ...records({}), expenses: [e('a', '2025-05-10'), e('b', '2025-05-25'), e('c', '2025-05-01', 'm2')] };
    expect(owesSinceDays(base, 'm2', '2025-06-01')).toBe(22);
    const paid = { id: 's', householdId: 'h1', from: 'm2', to: 'm1', paise: 500, date: '2025-05-15', method: 'cash' as const, createdAt: T0, updatedAt: T0 };
    expect(owesSinceDays({ ...base, settlements: [paid] }, 'm2', '2025-06-01')).toBe(7);
    expect(owesSinceDays(base, 'nobody', '2025-06-01')).toBeNull();
  });
});
