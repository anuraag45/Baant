import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileRepo } from './fileRepo';
import {
  handleCreateHousehold,
  handleCreateInvite,
  handleLeave,
  handleListDevices,
  handlePeekInvite,
  handleRedeem,
  handleRemoveDevice,
  handleSync,
  type Deps,
} from './handlers';
import { createLimiter } from './limiter';
import { T0, at, expense, house, member, records } from './testkit';
import { newToken } from './tokens';

let dir: string;
let deps: Deps;
let clock = 0;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-api-'));
  clock = 0;
  deps = { repo: new FileRepo(dir), now: () => at(clock) };
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const bearer = (token: string) => `Bearer ${token}`;

async function created() {
  const reply = await handleCreateHousehold({ householdId: 'h1', name: 'Flat 4B', memberId: 'm1' }, deps);
  if (!reply.body.ok) {
    throw new Error('create failed');
  }
  return reply.body.data;
}

describe('create household', () => {
  it('returns a device token and an invite, and refuses a taken id', async () => {
    const data = await created();
    expect(data.deviceToken).toMatch(/^bd_/);
    expect(data.inviteToken).toMatch(/^bi_/);
    expect(data.inviteExpiresAt > T0).toBe(true);
    const again = await handleCreateHousehold({ householdId: 'h1', name: 'x' }, deps);
    expect(again).toMatchObject({ status: 409, body: { ok: false, reason: 'exists' } });
  });

  it('rejects bad input and rate limits', async () => {
    expect((await handleCreateHousehold({ householdId: '', name: '' }, deps)).status).toBe(400);
    const limited = { ...deps, limiter: createLimiter(2, 60_000), ip: '1.2.3.4' };
    await handleCreateHousehold({ householdId: 'a', name: 'A' }, limited);
    await handleCreateHousehold({ householdId: 'b', name: 'B' }, limited);
    expect((await handleCreateHousehold({ householdId: 'c', name: 'C' }, limited)).status).toBe(429);
  });
});

describe('auth', () => {
  it('rejects sync without or with a wrong token', async () => {
    await created();
    expect((await handleSync(null, {}, deps)).status).toBe(401);
    expect((await handleSync('Bearer nope', {}, deps)).status).toBe(401);
    expect((await handleSync(bearer(newToken('device')), {}, deps)).status).toBe(401);
    expect((await handleSync(bearer(newToken('invite')), {}, deps)).status).toBe(401);
    expect((await handleCreateInvite(null, {}, deps)).status).toBe(401);
  });

  it('does not let a device push into another household', async () => {
    const a = await created();
    await handleCreateHousehold({ householdId: 'h2', name: 'Other' }, deps);
    const reply = await handleSync(
      bearer(a.deviceToken),
      { since: 0, records: records({ members: [member('x', 'Evil', 'h2')] }) },
      deps,
    );
    expect(reply.status).toBe(401);
  });
});

describe('sync validation', () => {
  it('rejects malformed records and shares that do not add up', async () => {
    const a = await created();
    const bad = expense('e1', 1000, at(1), { shares: [{ memberId: 'm1', paise: 999 }] });
    expect((await handleSync(bearer(a.deviceToken), { records: records({ expenses: [bad] }) }, deps)).status).toBe(400);
    const floaty = expense('e2', 10.5, at(1));
    expect((await handleSync(bearer(a.deviceToken), { records: records({ expenses: [floaty] }) }, deps)).status).toBe(400);
    expect((await handleSync(bearer(a.deviceToken), { since: -1 }, deps)).status).toBe(400);
  });

  it('caps the number of records per request', async () => {
    const a = await created();
    const many = Array.from({ length: 501 }, (_, i) => expense(`e${i}`, 1000, at(1)));
    const reply = await handleSync(bearer(a.deviceToken), { records: records({ expenses: many }) }, deps);
    expect(reply.status).toBe(413);
  });
});

describe('invite flow', () => {
  it('lets a second person peek, redeem and see the ledger', async () => {
    const a = await created();
    await handleSync(
      bearer(a.deviceToken),
      { records: records({ households: [house()], members: [member('m1', 'Aman'), member('m2', 'Riya')], expenses: [expense('e1', 45_000, at(1))] }) },
      deps,
    );

    const peek = await handlePeekInvite({ token: a.inviteToken }, deps);
    expect(peek.body).toMatchObject({ ok: true, data: { householdName: 'Flat 4B' } });

    const redeemed = await handleRedeem({ token: a.inviteToken, memberId: 'm2' }, deps);
    expect(redeemed.status).toBe(200);
    if (!redeemed.body.ok) throw new Error('redeem failed');
    expect(redeemed.body.data.records.expenses.map((e) => e.id)).toEqual(['e1']);

    const pulled = await handleSync(bearer(redeemed.body.data.deviceToken), { since: 0 }, deps);
    expect(pulled.body).toMatchObject({ ok: true });
  });

  it('answers friendly errors for bad, taken and expired invites', async () => {
    const a = await created();
    await handleSync(bearer(a.deviceToken), { records: records({ households: [house()], members: [member('m1', 'Aman'), member('m2', 'Riya')] }) }, deps);
    expect((await handleRedeem({ token: newToken('invite'), newMemberName: 'Sam' }, deps)).body).toEqual({ ok: false, reason: 'invalid_invite' });
    expect((await handleRedeem({ token: 'junk', newMemberName: 'Sam' }, deps)).body).toEqual({ ok: false, reason: 'invalid_invite' });
    expect((await handleRedeem({ token: a.inviteToken }, deps)).status).toBe(400);
    expect((await handleRedeem({ token: a.inviteToken, memberId: 'm1' }, deps)).body).toEqual({ ok: false, reason: 'member_taken' });
    expect((await handleRedeem({ token: a.inviteToken, memberId: 'nobody' }, deps)).body).toEqual({ ok: false, reason: 'unknown_member' });
    clock = 8 * 24 * 60;
    expect((await handleRedeem({ token: a.inviteToken, newMemberName: 'Sam' }, deps)).body).toEqual({ ok: false, reason: 'expired' });
    expect((await handlePeekInvite({ token: a.inviteToken }, deps)).body).toEqual({ ok: false, reason: 'expired' });
  });

  it('issues single-use invites that work once', async () => {
    const a = await created();
    const invite = await handleCreateInvite(bearer(a.deviceToken), { multiUse: false }, deps);
    if (!invite.body.ok) throw new Error('no invite');
    const token = invite.body.data.inviteToken;
    expect((await handleRedeem({ token, newMemberName: 'Sam' }, deps)).status).toBe(200);
    expect((await handleRedeem({ token, newMemberName: 'Tia' }, deps)).body).toEqual({ ok: false, reason: 'used' });
  });
});

const DAY = 24 * 60;

async function twoPhones() {
  const a = await created();
  await handleSync(
    bearer(a.deviceToken),
    { records: records({ households: [house()], members: [member('m1', 'Aman'), member('m2', 'Riya')] }) },
    deps,
  );
  clock = 1;
  const redeemed = await handleRedeem({ token: a.inviteToken, memberId: 'm2' }, deps);
  if (!redeemed.body.ok) throw new Error('redeem failed');
  return { aman: a.deviceToken, riya: redeemed.body.data.deviceToken, invite: a.inviteToken };
}

describe('device expiry', () => {
  it('answers 401 device_expired after 90 days of silence, and a revoked token 401 unauthorized', async () => {
    const a = await created();
    clock = 89 * DAY;
    expect((await handleSync(bearer(a.deviceToken), {}, deps)).status).toBe(200);
    clock = (89 + 91) * DAY;
    expect((await handleSync(bearer(a.deviceToken), {}, deps)).body).toEqual({ ok: false, reason: 'device_expired' });
    expect((await handleSync(bearer(a.deviceToken), {}, deps)).status).toBe(401);
    expect((await handleCreateInvite(bearer(a.deviceToken), {}, deps)).body).toEqual({ ok: false, reason: 'device_expired' });
    expect((await handleListDevices(bearer(a.deviceToken), deps)).body).toEqual({ ok: false, reason: 'device_expired' });
  });

  it('lets a phone that expired sign in again through a normal invite', async () => {
    const { aman, riya } = await twoPhones();
    clock = 60 * DAY;
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(200);
    clock = 100 * DAY;
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(200);
    expect((await handleSync(bearer(aman), {}, deps)).body).toEqual({ ok: false, reason: 'device_expired' });
    const invite = await handleCreateInvite(bearer(riya), {}, deps);
    if (!invite.body.ok) throw new Error('no invite');
    const token = invite.body.data.inviteToken;
    const peek = await handlePeekInvite({ token }, deps);
    expect(peek.body).toMatchObject({ ok: true, data: { members: [{ id: 'm1', taken: false }, { id: 'm2', taken: true }] } });
    const back = await handleRedeem({ token, memberId: 'm1' }, deps);
    if (!back.body.ok) throw new Error('could not rejoin');
    expect(back.body.data.memberId).toBe('m1');
    expect((await handleSync(bearer(back.body.data.deviceToken), {}, deps)).status).toBe(200);
    expect((await handleSync(bearer(aman), {}, deps)).status).toBe(401);
  });

  it('slides the expiry forward each time a phone is used', async () => {
    const a = await created();
    for (let day = 60; day <= 300; day += 60) {
      clock = day * DAY;
      expect((await handleSync(bearer(a.deviceToken), {}, deps)).status).toBe(200);
    }
  });

  it('gives a left phone a plain 401', async () => {
    const a = await created();
    await handleLeave(bearer(a.deviceToken), deps);
    expect((await handleSync(bearer(a.deviceToken), {}, deps)).body).toEqual({ ok: false, reason: 'unauthorized' });
  });
});

describe('devices list and remove', () => {
  it('lists phones with who is who and no tokens', async () => {
    const { aman, riya } = await twoPhones();
    const reply = await handleListDevices(bearer(aman), deps);
    if (!reply.body.ok) throw new Error('list failed');
    expect(reply.body.data.devices.map((d) => [d.memberId, d.isYou])).toEqual([
      ['m1', true],
      ['m2', false],
    ]);
    expect(JSON.stringify(reply.body)).not.toContain(riya);
    expect((await handleListDevices(null, deps)).status).toBe(401);
  });

  it('signs out one other phone and nothing else', async () => {
    const { aman, riya } = await twoPhones();
    const list = await handleListDevices(bearer(aman), deps);
    if (!list.body.ok) throw new Error('list failed');
    const target = list.body.data.devices.find((d) => d.memberId === 'm2')!;
    const removed = await handleRemoveDevice(bearer(aman), { deviceId: target.id }, deps);
    expect(removed.body).toEqual({ ok: true, data: { removed: true } });
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(401);
    expect((await handleSync(bearer(aman), {}, deps)).status).toBe(200);
    // Riya's person and records stay, so a new invite can claim her again.
    const peek = await handlePeekInvite({ token: (await twoPhonesInvite(aman)) }, deps);
    expect(peek.body).toMatchObject({ ok: true, data: { members: [{ id: 'm1', taken: true }, { id: 'm2', taken: false }] } });
  });

  it('refuses unknown devices, your own phone, other households and bad input', async () => {
    const { aman } = await twoPhones();
    const other = await handleCreateHousehold({ householdId: 'h2', name: 'Other', memberId: 'x1' }, deps);
    if (!other.body.ok) throw new Error('create failed');
    const theirs = await handleListDevices(bearer(other.body.data.deviceToken), deps);
    if (!theirs.body.ok) throw new Error('list failed');
    const theirId = theirs.body.data.devices[0]!.id;
    expect((await handleRemoveDevice(bearer(aman), { deviceId: theirId }, deps)).body).toEqual({ ok: false, reason: 'not_found' });
    expect((await handleRemoveDevice(bearer(aman), { deviceId: 'nope' }, deps)).status).toBe(404);
    const mine = await handleListDevices(bearer(aman), deps);
    if (!mine.body.ok) throw new Error('list failed');
    const myId = mine.body.data.devices.find((d) => d.isYou)!.id;
    expect((await handleRemoveDevice(bearer(aman), { deviceId: myId }, deps)).status).toBe(400);
    expect((await handleRemoveDevice(bearer(aman), {}, deps)).status).toBe(400);
    expect((await handleRemoveDevice(null, { deviceId: theirId }, deps)).status).toBe(401);
    // The other household's phone is still signed in.
    expect((await handleSync(bearer(other.body.data.deviceToken), {}, deps)).status).toBe(200);
  });
});

async function twoPhonesInvite(token: string): Promise<string> {
  const invite = await handleCreateInvite(bearer(token), {}, deps);
  if (!invite.body.ok) throw new Error('no invite');
  return invite.body.data.inviteToken;
}

describe('removing a member', () => {
  it('signs the removed member out once the removal reaches the server', async () => {
    const { aman, riya } = await twoPhones();
    const gone = { ...member('m2', 'Riya'), updatedAt: at(5), deletedAt: at(5) };
    clock = 6;
    expect((await handleSync(bearer(aman), { records: records({ members: [gone] }) }, deps)).status).toBe(200);
    expect((await handleSync(bearer(riya), {}, deps)).body).toEqual({ ok: false, reason: 'unauthorized' });
    expect((await handleSync(bearer(aman), {}, deps)).status).toBe(200);
  });

  it('keeps the phone of a member whose removal lost to a newer restore', async () => {
    const { aman, riya } = await twoPhones();
    clock = 10;
    const back = { ...member('m2', 'Riya'), updatedAt: at(9) };
    await handleSync(bearer(aman), { records: records({ members: [back] }) }, deps);
    const gone = { ...member('m2', 'Riya'), updatedAt: at(5), deletedAt: at(5) };
    await handleSync(bearer(aman), { records: records({ members: [gone] }) }, deps);
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(200);
  });

  it('keeps removed members out of invites', async () => {
    const { aman, invite } = await twoPhones();
    const gone = { ...member('m2', 'Riya'), updatedAt: at(5), deletedAt: at(5) };
    clock = 6;
    await handleSync(bearer(aman), { records: records({ members: [gone] }) }, deps);
    const peek = await handlePeekInvite({ token: invite }, deps);
    expect(peek.body).toMatchObject({ ok: true, data: { members: [{ id: 'm1' }] } });
    expect((await handleRedeem({ token: invite, memberId: 'm2' }, deps)).body).toEqual({ ok: false, reason: 'unknown_member' });
  });
});

describe('removing people through sync', () => {
  const gone = (id: string, name: string, when: number) => ({ ...member(id, name), updatedAt: at(when), deletedAt: at(when) });

  it('refuses a push that removes the pushing phone\'s own person, and applies nothing from it', async () => {
    const { aman, riya } = await twoPhones();
    clock = 5;
    const reply = await handleSync(bearer(aman), { records: records({ members: [gone('m1', 'Aman', 5)], expenses: [expense('e1', 1000, at(5))] }) }, deps);
    expect(reply).toMatchObject({ status: 403, body: { ok: false, reason: 'forbidden' } });
    const pulled = await handleSync(bearer(riya), { since: 0 }, deps);
    if (!pulled.body.ok) throw new Error('pull failed');
    expect(pulled.body.data.records.members.find((m) => m.id === 'm1')?.deletedAt).toBeUndefined();
    expect(pulled.body.data.records.expenses).toHaveLength(0);
    expect((await handleSync(bearer(aman), {}, deps)).status).toBe(200);
  });

  it('lets a phone remove someone else, which signs that phone out', async () => {
    const { aman, riya } = await twoPhones();
    clock = 5;
    expect((await handleSync(bearer(aman), { records: records({ members: [gone('m2', 'Riya', 5)] }) }, deps)).status).toBe(200);
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(401);
  });

  it('keeps at least one person in the household', async () => {
    // A device with no person of its own (a household shared before it had one).
    const made = await handleCreateHousehold({ householdId: 'h1', name: 'Flat 4B' }, deps);
    if (!made.body.ok) throw new Error('create failed');
    const token = bearer(made.body.data.deviceToken);
    await handleSync(token, { records: records({ households: [house()], members: [member('m1', 'Aman'), member('m2', 'Riya')] }) }, deps);
    clock = 5;
    const all = await handleSync(token, { records: records({ members: [gone('m1', 'Aman', 5), gone('m2', 'Riya', 5)] }) }, deps);
    expect(all).toMatchObject({ status: 403, body: { ok: false, reason: 'forbidden' } });
    expect((await handleSync(token, { records: records({ members: [gone('m1', 'Aman', 5)] }) }, deps)).status).toBe(200);
  });
});

describe('moving to a new phone', () => {
  it('makes a one-time invite that signs the old phone out when it is used', async () => {
    const { riya } = await twoPhones();
    const made = await handleCreateInvite(bearer(riya), { moveMemberId: 'm2' }, deps);
    if (!made.body.ok) throw new Error('no invite');
    const peek = await handlePeekInvite({ token: made.body.data.inviteToken }, deps);
    expect(peek.body).toMatchObject({ ok: true, data: { moveMemberId: 'm2' } });
    // Nothing changes until the new phone redeems.
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(200);
    const redeemed = await handleRedeem({ token: made.body.data.inviteToken, memberId: 'm2' }, deps);
    if (!redeemed.body.ok) throw new Error('redeem failed');
    expect(redeemed.body.data.memberId).toBe('m2');
    expect((await handleSync(bearer(riya), {}, deps)).body).toEqual({ ok: false, reason: 'unauthorized' });
    expect((await handleSync(bearer(redeemed.body.data.deviceToken), {}, deps)).status).toBe(200);
    expect((await handleRedeem({ token: made.body.data.inviteToken, memberId: 'm2' }, deps)).body).toEqual({ ok: false, reason: 'used' });
  });

  it('refuses a move invite for someone who is not in the household', async () => {
    const { aman } = await twoPhones();
    expect((await handleCreateInvite(bearer(aman), { moveMemberId: 'ghost' }, deps)).body).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('lets a phone move only its own person', async () => {
    const { aman, riya } = await twoPhones();
    const other = await handleCreateInvite(bearer(aman), { moveMemberId: 'm2' }, deps);
    expect(other).toMatchObject({ status: 403, body: { ok: false, reason: 'forbidden' } });
    // Nothing was created, and Riya's phone still works.
    expect((await handleSync(bearer(riya), {}, deps)).status).toBe(200);
    expect((await handleListDevices(bearer(aman), deps)).body).toMatchObject({ ok: true, data: { devices: [{ memberId: 'm1' }, { memberId: 'm2' }] } });
    expect((await handleCreateInvite(bearer(aman), { moveMemberId: 'm1' }, deps)).body.ok).toBe(true);
  });

  it('cannot be used to join as a new person or as someone else', async () => {
    const { riya } = await twoPhones();
    const made = await handleCreateInvite(bearer(riya), { moveMemberId: 'm2' }, deps);
    if (!made.body.ok) throw new Error('no invite');
    const token = made.body.data.inviteToken;
    expect((await handleRedeem({ token, newMemberName: 'Sam' }, deps)).body).toEqual({ ok: false, reason: 'invalid_invite' });
    expect((await handleRedeem({ token, memberId: 'm1' }, deps)).body).toEqual({ ok: false, reason: 'invalid_invite' });
  });
});
