import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEVICE_TTL_MS, hashToken, newToken } from './tokens';
import { T0, at, expense, house, member, records } from './testkit';
import type { LedgerRepo, PushPrefs } from './repo';

export type RepoHarness = { repo: LedgerRepo; teardown?: () => Promise<void> | void };

/** The behaviour every LedgerRepo must have. Run against FileRepo, and against PrismaRepo on real PostgreSQL. */
export function describeRepoContract(make: () => Promise<RepoHarness>): void {
  let repo: LedgerRepo;
  let teardown: RepoHarness['teardown'];

  beforeEach(async () => {
    ({ repo, teardown } = await make());
  });

  afterEach(async () => {
    await teardown?.();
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

  it('keeps the importKey of an imported expense', async () => {
    await setup();
    const imported = expense('e1', 1000, at(1), { source: 'import', importKey: 'imp:2025-06-01:1000:abc:1' });
    await repo.upsertRecords('h1', records({ expenses: [imported, expense('e2', 500, at(1))] }), at(1));
    const { records: all } = await repo.getRecords('h1', 0);
    expect(all.expenses.find((e) => e.id === 'e1')).toEqual(imported);
    expect(all.expenses.find((e) => e.id === 'e2')).not.toHaveProperty('importKey');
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

  it('frees a member when its device is removed', async () => {
    const { invite } = await setup();
    const device = newToken('device');
    const claim = { memberId: 'm2' };
    await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim, deviceTokenHash: hashToken(device), now: at(1) });
    const info = await repo.findDevice(hashToken(device));
    await repo.removeDevice(info!.id);
    expect(await repo.findDevice(hashToken(device))).toBeNull();
    const again = await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim, deviceTokenHash: hashToken(newToken('device')), now: at(2) });
    expect(again.ok).toBe(true);
  });

  it('lets only one of many concurrent claims of a member win', async () => {
    const { invite } = await setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim: { memberId: 'm2' }, deviceTokenHash: hashToken(newToken('device')), now: at(1) }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'member_taken')).toBe(true);
  });

  it('lets only one concurrent redeem use a single-use invite', async () => {
    await setup();
    const single = newToken('invite');
    await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(single), multiUse: false, now: at(0) });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        repo.redeemInvite({ inviteTokenHash: hashToken(single), claim: { newMemberName: `P${i}` }, deviceTokenHash: hashToken(newToken('device')), now: at(1) }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const { records: all } = await repo.getRecords('h1', 0);
    expect(all.members).toHaveLength(3);
  });

  describe('devices', () => {
    async function join(invite: string, memberId: string, now = at(1)) {
      const token = newToken('device');
      const result = await repo.redeemInvite({
        inviteTokenHash: hashToken(invite),
        claim: { memberId },
        deviceTokenHash: hashToken(token),
        deviceLabel: 'Android phone',
        now,
      });
      expect(result.ok).toBe(true);
      return token;
    }

    it('gives a new device a 90 day expiry that slides when it is used', async () => {
      const { device } = await setup();
      const first = await repo.findDevice(hashToken(device));
      expect(first?.expiresAt).toBe(new Date(Date.parse(T0) + DEVICE_TTL_MS).toISOString());
      await repo.touchDevice(first!.id, at(60 * 24 * 30));
      const later = await repo.findDevice(hashToken(device));
      expect(later?.lastSeenAt).toBe(at(60 * 24 * 30));
      expect(later?.expiresAt).toBe(new Date(Date.parse(at(60 * 24 * 30)) + DEVICE_TTL_MS).toISOString());
    });

    it('lists phones without tokens and removes only the one asked for', async () => {
      const { invite, device } = await setup();
      const riya = await join(invite, 'm2');
      const list = await repo.listDevices('h1');
      expect(list.map((d) => d.memberId)).toEqual(['m1', 'm2']);
      expect(list[1]).toMatchObject({ label: 'Android phone', createdAt: at(1) });
      expect(JSON.stringify(list)).not.toContain(hashToken(riya));
      await repo.removeDevice(list[1]!.id);
      expect(await repo.findDevice(hashToken(riya))).toBeNull();
      expect(await repo.findDevice(hashToken(device))).not.toBeNull();
      expect(await repo.listDevices('other')).toEqual([]);
    });

    it('revokes the phones of removed members only', async () => {
      const { invite, device } = await setup();
      const riya = await join(invite, 'm2');
      expect(await repo.revokeRemovedMembersDevices('h1')).toBe(0);
      await repo.upsertRecords(
        'h1',
        records({ members: [{ ...member('m2', 'Riya'), updatedAt: at(5), deletedAt: at(5) }] }),
        at(5),
      );
      expect(await repo.revokeRemovedMembersDevices('h1')).toBe(1);
      expect(await repo.findDevice(hashToken(riya))).toBeNull();
      expect(await repo.findDevice(hashToken(device))).not.toBeNull();
      const { records: all } = await repo.getRecords('h1', 0);
      expect(all.members.find((m) => m.id === 'm2')?.deletedAt).toBe(at(5));
    });

    it('lets an expired phone give up its person to a normal invite', async () => {
      const { invite, device } = await setup();
      const later = 91 * 24 * 60;
      const fresh = newToken('invite');
      await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(fresh), multiUse: true, now: at(later) });
      // Aman's phone (m1) has not been used for 91 days, so it has expired.
      const peek = await repo.peekInvite(hashToken(fresh), at(later));
      expect(peek).toMatchObject({ ok: true, members: [{ id: 'm1', taken: false }, { id: 'm2', taken: false }] });
      // Before it expires the person is still taken.
      expect(await repo.peekInvite(hashToken(invite), at(1))).toMatchObject({ members: [{ id: 'm1', taken: true }, { id: 'm2' }] });
      const replacement = newToken('device');
      const result = await repo.redeemInvite({
        inviteTokenHash: hashToken(fresh),
        claim: { memberId: 'm1' },
        deviceTokenHash: hashToken(replacement),
        now: at(later),
      });
      expect(result).toEqual({ ok: true, householdId: 'h1', memberId: 'm1' });
      expect(await repo.findDevice(hashToken(device))).toBeNull();
      expect(await repo.findDevice(hashToken(replacement))).toMatchObject({ memberId: 'm1' });
      expect(await repo.listDevices('h1')).toHaveLength(1);
    });

    it('still refuses a person whose phone has not expired', async () => {
      await setup();
      const fresh = newToken('invite');
      await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(fresh), multiUse: true, now: at(60 * 24 * 89) });
      const result = await repo.redeemInvite({
        inviteTokenHash: hashToken(fresh),
        claim: { memberId: 'm1' },
        deviceTokenHash: hashToken(newToken('device')),
        now: at(60 * 24 * 89),
      });
      expect(result).toEqual({ ok: false, reason: 'member_taken' });
    });

    it('hides removed members from invites', async () => {
      const { invite } = await setup();
      await repo.upsertRecords(
        'h1',
        records({ members: [{ ...member('m2', 'Riya'), updatedAt: at(5), deletedAt: at(5) }] }),
        at(5),
      );
      const peek = await repo.peekInvite(hashToken(invite), at(6));
      expect(peek).toMatchObject({ ok: true, members: [{ id: 'm1' }] });
      const claim = await repo.redeemInvite({
        inviteTokenHash: hashToken(invite),
        claim: { memberId: 'm2' },
        deviceTokenHash: hashToken(newToken('device')),
        now: at(6),
      });
      expect(claim).toEqual({ ok: false, reason: 'unknown_member' });
    });
  });

  describe('moving a member to a new phone', () => {
    async function moveInvite(memberId: string) {
      const token = newToken('invite');
      await repo.createInvite({ householdId: 'h1', tokenHash: hashToken(token), multiUse: false, forMemberId: memberId, now: at(2) });
      return token;
    }

    it('claims a member that already has a phone and signs the old phone out', async () => {
      const { device } = await setup();
      const move = await moveInvite('m1');
      const peek = await repo.peekInvite(hashToken(move), at(3));
      expect(peek).toMatchObject({ ok: true, moveMemberId: 'm1' });
      const fresh = newToken('device');
      const result = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { memberId: 'm1' }, deviceTokenHash: hashToken(fresh), now: at(3) });
      expect(result).toEqual({ ok: true, householdId: 'h1', memberId: 'm1' });
      expect(await repo.findDevice(hashToken(device))).toBeNull();
      expect(await repo.findDevice(hashToken(fresh))).toMatchObject({ memberId: 'm1' });
      expect(await repo.listDevices('h1')).toHaveLength(1);
    });

    it('works once and only for its member', async () => {
      const { device } = await setup();
      const move = await moveInvite('m1');
      const wrong = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { memberId: 'm2' }, deviceTokenHash: hashToken(newToken('device')), now: at(3) });
      expect(wrong).toEqual({ ok: false, reason: 'invalid' });
      const stranger = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { newMemberName: 'Sam' }, deviceTokenHash: hashToken(newToken('device')), now: at(3) });
      expect(stranger).toEqual({ ok: false, reason: 'invalid' });
      expect(await repo.findDevice(hashToken(device))).not.toBeNull();
      const ok = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { memberId: 'm1' }, deviceTokenHash: hashToken(newToken('device')), now: at(3) });
      expect(ok.ok).toBe(true);
      const again = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { memberId: 'm1' }, deviceTokenHash: hashToken(newToken('device')), now: at(4) });
      expect(again).toEqual({ ok: false, reason: 'used' });
      expect((await repo.getRecords('h1', 0)).records.members).toHaveLength(2);
    });

    it('leaves the old phone alone when the move fails', async () => {
      const { device } = await setup();
      const move = await moveInvite('m1');
      const late = at(8 * 24 * 60);
      const expired = await repo.redeemInvite({ inviteTokenHash: hashToken(move), claim: { memberId: 'm1' }, deviceTokenHash: hashToken(newToken('device')), now: late });
      expect(expired).toEqual({ ok: false, reason: 'expired' });
      expect(await repo.findDevice(hashToken(device))).not.toBeNull();
    });
  });

  describe('push subscriptions', () => {
    const prefs: PushPrefs = { expenses: true, settlements: true, bills: true, owed: true, amounts: false, lang: 'english' };
    const sub = (deviceId: string, endpoint: string, over: Partial<PushPrefs> = {}) => ({
      deviceId,
      endpoint,
      p256dh: 'key-' + deviceId,
      auth: 'auth-' + deviceId,
      prefs: { ...prefs, ...over },
      now: at(1),
    });

    it('stores one subscription per device and replaces it', async () => {
      const { device } = await setup();
      const id = (await repo.findDevice(hashToken(device)))!.id;
      expect(await repo.listPushSubscriptions('h1')).toEqual([]);
      await repo.savePushSubscription(sub(id, 'https://fcm.googleapis.com/a'));
      await repo.savePushSubscription(sub(id, 'https://fcm.googleapis.com/b', { lang: 'hinglish', amounts: true }));
      const list = await repo.listPushSubscriptions('h1');
      expect(list).toEqual([
        {
          deviceId: id,
          memberId: 'm1',
          endpoint: 'https://fcm.googleapis.com/b',
          p256dh: 'key-' + id,
          auth: 'auth-' + id,
          prefs: { ...prefs, lang: 'hinglish', amounts: true },
        },
      ]);
      expect(await repo.listPushHouseholds()).toEqual(['h1']);
    });

    it('gives an endpoint to the newest device that registers it', async () => {
      const { device, invite } = await setup();
      const first = (await repo.findDevice(hashToken(device)))!.id;
      const joined = await repo.redeemInvite({ inviteTokenHash: hashToken(invite), claim: { memberId: 'm2' }, deviceTokenHash: hashToken(newToken('device')), now: at(2) });
      expect(joined.ok).toBe(true);
      const second = (await repo.listDevices('h1')).find((d) => d.id !== first)!.id;
      await repo.savePushSubscription(sub(first, 'https://fcm.googleapis.com/same'));
      await repo.savePushSubscription(sub(second, 'https://fcm.googleapis.com/same'));
      expect((await repo.listPushSubscriptions('h1')).map((s) => s.deviceId)).toEqual([second]);
    });

    it('ignores a device that does not exist', async () => {
      await setup();
      await repo.savePushSubscription(sub('nope', 'https://fcm.googleapis.com/x'));
      expect(await repo.listPushSubscriptions('h1')).toEqual([]);
      expect(await repo.listPushHouseholds()).toEqual([]);
    });

    it('removes by device and by endpoint', async () => {
      const { device } = await setup();
      const id = (await repo.findDevice(hashToken(device)))!.id;
      await repo.savePushSubscription(sub(id, 'https://fcm.googleapis.com/a'));
      await repo.removePushSubscription(id);
      expect(await repo.listPushSubscriptions('h1')).toEqual([]);
      await repo.savePushSubscription(sub(id, 'https://fcm.googleapis.com/a'));
      await repo.removePushSubscriptionByEndpoint('https://fcm.googleapis.com/a');
      expect(await repo.listPushSubscriptions('h1')).toEqual([]);
      await expect(repo.removePushSubscription(id)).resolves.toBeUndefined();
    });

    it('drops the subscription when its device is removed', async () => {
      const { device } = await setup();
      const id = (await repo.findDevice(hashToken(device)))!.id;
      await repo.savePushSubscription(sub(id, 'https://fcm.googleapis.com/a'));
      await repo.removeDevice(id);
      expect(await repo.listPushSubscriptions('h1')).toEqual([]);
      expect(await repo.listPushHouseholds()).toEqual([]);
    });

    it('claims a reminder once and forgets old ones', async () => {
      await setup();
      expect(await repo.claimReminder('h1', 'bill:r1:2025-06-03:d1', at(0))).toBe(true);
      expect(await repo.claimReminder('h1', 'bill:r1:2025-06-03:d1', at(5))).toBe(false);
      expect(await repo.claimReminder('h1', 'bill:r1:2025-07-03:d1', at(5))).toBe(true);
      const later = at(61 * 24 * 60);
      expect(await repo.claimReminder('h1', 'bill:r1:2025-06-03:d1', later)).toBe(true);
    });

    it('lets a released claim be taken again', async () => {
      await setup();
      expect(await repo.claimReminder('h1', 'owe:d1:w1', at(1))).toBe(true);
      await repo.releaseReminder('h1', 'owe:d1:w1');
      expect(await repo.claimReminder('h1', 'owe:d1:w1', at(2))).toBe(true);
      await expect(repo.releaseReminder('h1', 'never-claimed')).resolves.toBeUndefined();
    });

    it('claims exactly once under concurrent callers', async () => {
      await setup();
      const results = await Promise.all(Array.from({ length: 5 }, () => repo.claimReminder('h1', 'owe:d1:w1', at(1))));
      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });

  it('answers a ping', async () => {
    await expect(repo.ping()).resolves.toBeUndefined();
  });

  it('stores large amounts exactly', async () => {
    await setup();
    const big = 9_000_000_000_000;
    await repo.upsertRecords('h1', records({ expenses: [expense('big', big, at(1))] }), at(1));
    const { records: all } = await repo.getRecords('h1', 0);
    expect(all.expenses[0]?.amountPaise).toBe(big);
    expect(all.expenses[0]?.shares.reduce((n, s) => n + s.paise, 0)).toBe(big);
  });
}
