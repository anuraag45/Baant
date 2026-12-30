import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileRepo } from './fileRepo';
import { hashToken, newToken } from './tokens';
import { T0, at, expense, house, member, records } from './testkit';
import type { LedgerRepo } from './repo';

let dir: string;
let repo: LedgerRepo;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-file-'));
  repo = new FileRepo(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const device = newToken('device');
  const invite = newToken('invite');
  const created = await repo.createHousehold({
    householdId: 'h1',
    name: 'Flat 4B',
    deviceTokenHash: hashToken(device),
    memberId: 'm1',
    inviteTokenHash: hashToken(invite),
    now: T0,
  });
  expect(created).toEqual({ ok: true });
  await repo.upsertRecords(
    'h1',
    records({ households: [house()], members: [member('m1', 'Aman'), member('m2', 'Riya')] }),
    T0,
  );
  return { device, invite };
}

describe('FileRepo', () => {
  it('creates a household once and registers the first device', async () => {
    const { device } = await setup();
    expect(await repo.findDevice(hashToken(device))).toMatchObject({ householdId: 'h1', memberId: 'm1' });
    expect(await repo.findDevice(hashToken(newToken('device')))).toBeNull();
    const again = await repo.createHousehold({
      householdId: 'h1',
      name: 'x',
      deviceTokenHash: hashToken(newToken('device')),
      memberId: null,
      inviteTokenHash: hashToken(newToken('invite')),
      now: T0,
    });
    expect(again).toEqual({ ok: false, reason: 'exists' });
  });

  it('never stores raw tokens', async () => {
    const { device, invite } = await setup();
    const text = fs.readFileSync(path.join(dir, 'ledger.json'), 'utf8');
    expect(text).not.toContain(device);
    expect(text).not.toContain(invite);
    expect(text).toContain(hashToken(device));
  });

  it('returns only records newer than the cursor', async () => {
    await setup();
    const first = await repo.getRecords('h1', 0);
    expect(first.records.members).toHaveLength(2);
    const pushed = await repo.upsertRecords('h1', records({ expenses: [expense('e1', 1000, at(1))] }), at(1));
    expect(pushed.changed).toBe(1);
    const next = await repo.getRecords('h1', first.cursor);
    expect(next.records.expenses.map((e) => e.id)).toEqual(['e1']);
    expect(next.records.members).toHaveLength(0);
    expect(next.cursor).toBe(pushed.cursor);
  });

  it('keeps the newest version and ignores stale or identical pushes', async () => {
    await setup();
    await repo.upsertRecords('h1', records({ expenses: [expense('e1', 1000, at(5), { note: 'new' })] }), at(5));
    const stale = await repo.upsertRecords('h1', records({ expenses: [expense('e1', 900, at(1), { note: 'old' })] }), at(6));
    expect(stale.changed).toBe(0);
    const same = await repo.upsertRecords('h1', records({ expenses: [expense('e1', 1000, at(5), { note: 'new' })] }), at(6));
    expect(same.changed).toBe(0);
    const { records: all } = await repo.getRecords('h1', 0);
    expect(all.expenses[0]?.note).toBe('new');
  });

  it('propagates a tombstone', async () => {
    await setup();
    await repo.upsertRecords('h1', records({ expenses: [expense('e1', 1000, at(1))] }), at(1));
    const before = (await repo.getRecords('h1', 0)).cursor;
    await repo.upsertRecords(
      'h1',
      records({ expenses: [expense('e1', 1000, at(1), { updatedAt: at(2), deletedAt: at(2) })] }),
      at(2),
    );
    const delta = await repo.getRecords('h1', before);
    expect(delta.records.expenses[0]?.deletedAt).toBe(at(2));
  });

  it('serializes overlapping writes without losing any', async () => {
    await setup();
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        repo.upsertRecords('h1', records({ expenses: [expense(`e${i}`, 1000 + i, at(i))] }), at(i)),
      ),
    );
    const { records: all, cursor } = await repo.getRecords('h1', 0);
    expect(all.expenses).toHaveLength(25);
    expect(cursor).toBe(2 + 1 + 25);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'ledger.json'), 'utf8')).version).toBe(1);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('shares nothing across households', async () => {
    await setup();
    expect((await repo.getRecords('other', 0)).records.members).toHaveLength(0);
  });

  describe('invites', () => {
    it('lists members on peek and marks claimed ones', async () => {
      const { invite } = await setup();
      const peek = await repo.peekInvite(hashToken(invite), at(1));
      expect(peek).toEqual({
        ok: true,
        householdName: 'Flat 4B',
        members: [
          { id: 'm1', name: 'Aman', taken: true },
          { id: 'm2', name: 'Riya', taken: false },
        ],
      });
      expect(await repo.peekInvite(hashToken(newToken('invite')), at(1))).toEqual({ ok: false, reason: 'invalid' });
    });

    it('lets a member be claimed once', async () => {
      const { invite } = await setup();
      const device = newToken('device');
      const claim = { memberId: 'm2' };
      const ok = await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim, deviceTokenHash: hashToken(device), now: at(1) });
      expect(ok).toEqual({ ok: true, householdId: 'h1', memberId: 'm2' });
      expect(await repo.findDevice(hashToken(device))).toMatchObject({ memberId: 'm2' });
      const again = await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim, deviceTokenHash: hashToken(newToken('device')), now: at(2) });
      expect(again).toEqual({ ok: false, reason: 'member_taken' });
      const unknown = await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim: { memberId: 'zzz' }, deviceTokenHash: hashToken(newToken('device')), now: at(2) });
      expect(unknown).toEqual({ ok: false, reason: 'unknown_member' });
    });

    it('creates a member for a new name and syncs it to others', async () => {
      const { invite } = await setup();
      const before = (await repo.getRecords('h1', 0)).cursor;
      const result = await repo.redeemInvite({
        inviteTokenHash: hashToken(invite),
        claim: { newMemberName: 'Sam' },
        deviceTokenHash: hashToken(newToken('device')),
        now: at(1),
      });
      expect(result.ok).toBe(true);
      const delta = await repo.getRecords('h1', before);
      expect(delta.records.members.map((m) => m.name)).toEqual(['Sam']);
    });

    it('honours single-use and expiry', async () => {
      await setup();
      const single = newToken('invite');
      await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(single), multiUse: false, now: at(0) });
      const redeem = (claim: { newMemberName: string }, now: string) =>
        repo.redeemInvite({ inviteTokenHash: hashToken(single), claim, deviceTokenHash: hashToken(newToken('device')), now });
      expect((await redeem({ newMemberName: 'A' }, at(1))).ok).toBe(true);
      expect(await redeem({ newMemberName: 'B' }, at(2))).toEqual({ ok: false, reason: 'used' });

      const multi = newToken('invite');
      await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(multi), multiUse: true, now: at(0) });
      const week = 7 * 24 * 60 + 1;
      expect(
        await repo.redeemInvite({ inviteTokenHash: hashToken(multi), claim: { newMemberName: 'C' }, deviceTokenHash: hashToken(newToken('device')), now: at(week) }),
      ).toEqual({ ok: false, reason: 'expired' });
      expect(
        (await repo.redeemInvite({ inviteTokenHash: hashToken(multi), claim: { newMemberName: 'C' }, deviceTokenHash: hashToken(newToken('device')), now: at(60) })).ok,
      ).toBe(true);
    });
  });
});
