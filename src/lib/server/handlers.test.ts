import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileRepo } from './fileRepo';
import {
  handleCreateHousehold,
  handleCreateInvite,
  handlePeekInvite,
  handleRedeem,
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
