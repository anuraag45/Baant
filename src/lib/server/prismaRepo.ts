import type { Prisma, PrismaClient } from '@prisma/client';
import { pickNewer } from '@/lib/ledger/merge';
import type { LedgerRecords } from '@/lib/ledger/model';
import {
  expenseFromRow,
  expenseToRow,
  householdFromRow,
  householdToRow,
  memberFromRow,
  memberToRow,
  recurringFromRow,
  recurringToRow,
  settlementFromRow,
  settlementToRow,
  sharesToRows,
} from './prismaMap';
import { sameRecord } from '@/lib/ledger/canonical';
import { emptyRecords } from './schema';
import { checkInvite, deviceExpiry, inviteExpiry, isExpired } from './tokens';
import type {
  CreateHouseholdInput,
  CreateHouseholdResult,
  CreateInviteInput,
  DeviceInfo,
  DeviceListItem,
  LedgerRepo,
  PeekResult,
  PushPrefs,
  PushSubscriptionRow,
  RecordsPage,
  RedeemInput,
  RedeemResult,
  SavePushSubscriptionInput,
} from './repo';

type Tx = Prisma.TransactionClient;

/** Sent-reminder markers older than this are forgotten. */
const REMINDER_KEEP_MS = 60 * 86_400_000;
type Existing = { id: string; updatedAt: string; deletedAt?: string };

/** PostgreSQL storage through Prisma. Selected only when DATABASE_URL is set. */
export class PrismaRepo implements LedgerRepo {
  constructor(private readonly db: PrismaClient) {}

  async createHousehold(input: CreateHouseholdInput): Promise<CreateHouseholdResult> {
    return this.db.$transaction(async (tx) => {
      if (await tx.household.findUnique({ where: { id: input.householdId }, select: { id: true } })) {
        return { ok: false, reason: 'exists' } as const;
      }
      await tx.household.create({
        data: { id: input.householdId, name: input.name, createdAt: input.now, updatedAt: input.now },
      });
      await tx.device.create({
        data: {
          id: crypto.randomUUID(),
          householdId: input.householdId,
          memberId: input.memberId,
          tokenHash: input.deviceTokenHash,
          label: input.deviceLabel ?? null,
          createdAt: input.now,
          lastSeenAt: input.now,
          expiresAt: deviceExpiry(input.now),
        },
      });
      await tx.invite.create({
        data: {
          id: crypto.randomUUID(),
          householdId: input.householdId,
          tokenHash: input.inviteTokenHash,
          expiresAt: inviteExpiry(input.now),
          multiUse: true,
          createdAt: input.now,
        },
      });
      return { ok: true } as const;
    });
  }

  async createInvite(input: CreateInviteInput): Promise<void> {
    await this.db.invite.create({
      data: {
        id: crypto.randomUUID(),
        householdId: input.householdId,
        tokenHash: input.tokenHash,
        expiresAt: inviteExpiry(input.now),
        multiUse: input.multiUse,
        forMemberId: input.forMemberId ?? null,
        createdAt: input.now,
      },
    });
  }

  async peekInvite(inviteTokenHash: string, now: string): Promise<PeekResult> {
    const invite = await this.db.invite.findUnique({
      where: { tokenHash: inviteTokenHash },
      include: { household: { include: { members: true, devices: true } } },
    });
    if (!invite) {
      return { ok: false, reason: 'invalid' };
    }
    const check = checkInvite(invite, now);
    if (!check.ok) {
      return check;
    }
    const { household } = invite;
    // A phone whose token has expired no longer holds its person.
    const taken = new Set(household.devices.filter((d) => !isExpired(d, now)).map((d) => d.memberId));
    return {
      ok: true,
      householdName: household.name,
      ...(invite.forMemberId ? { moveMemberId: invite.forMemberId } : {}),
      members: household.members
        .filter((m) => m.deletedAt === null)
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))
        .map((m) => ({ id: m.id, name: m.name, taken: taken.has(m.id) })),
    };
  }

  async redeemInvite(input: RedeemInput): Promise<RedeemResult> {
    try {
      return await this.redeemOnce(input);
    } catch (error) {
      // The unique (householdId, memberId) constraint turns a concurrent double claim into this error.
      if ((error as { code?: string } | null)?.code === 'P2002' && 'memberId' in input.claim) {
        return { ok: false, reason: 'member_taken' };
      }
      throw error;
    }
  }

  private redeemOnce(input: RedeemInput): Promise<RedeemResult> {
    return this.db.$transaction(async (tx) => {
      const invite = await tx.invite.findUnique({ where: { tokenHash: input.inviteTokenHash } });
      if (!invite) {
        return { ok: false, reason: 'invalid' } as const;
      }
      const check = checkInvite(invite, input.now);
      if (!check.ok) {
        return check;
      }
      const householdId = invite.householdId;
      const moving = invite.forMemberId;
      if (moving && !('memberId' in input.claim && input.claim.memberId === moving)) {
        return { ok: false, reason: 'invalid' } as const;
      }

      let memberId = crypto.randomUUID();
      if ('memberId' in input.claim) {
        memberId = input.claim.memberId;
        if (
          !(await tx.member.findFirst({
            where: { id: memberId, householdId, deletedAt: null },
            select: { id: true },
          }))
        ) {
          return { ok: false, reason: 'unknown_member' } as const;
        }
        if (
          !moving &&
          (await tx.device.findFirst({
            where: { householdId, memberId, OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }] },
            select: { id: true },
          }))
        ) {
          return { ok: false, reason: 'member_taken' } as const;
        }
      }

      // Claim the use after the read-only checks and before any other write, so a redeem that
      // loses the race leaves no stray member behind. The conditional update waits on the row
      // lock of a concurrent claim and then sees usedCount = 1, so only one redeem of a
      // single-use invite can win.
      const claimed = await tx.invite.updateMany({
        where: invite.multiUse ? { id: invite.id } : { id: invite.id, usedCount: 0 },
        data: { usedCount: { increment: 1 } },
      });
      if (claimed.count === 0) {
        return { ok: false, reason: 'used' } as const;
      }

      if ('newMemberName' in input.claim) {
        const house = await tx.household.update({
          where: { id: householdId },
          data: { counter: { increment: 1 } },
          select: { counter: true },
        });
        await tx.member.create({
          data: {
            ...memberToRow(
              {
                id: memberId,
                householdId,
                name: input.claim.newMemberName,
                createdAt: input.now,
                updatedAt: input.now,
              },
              house.counter,
            ),
          },
        });
      }

      if ('memberId' in input.claim) {
        // A move signs the old phone out. Without a move, only an expired phone may be left on this
        // person, and the new phone replaces it. Never delete a live phone here: that would let a
        // concurrent claim wipe out the winner instead of failing on the unique constraint.
        await tx.device.deleteMany({
          where: moving ? { householdId, memberId } : { householdId, memberId, expiresAt: { lte: input.now } },
        });
      }
      await tx.device.create({
        data: {
          id: crypto.randomUUID(),
          householdId,
          memberId,
          tokenHash: input.deviceTokenHash,
          label: input.deviceLabel ?? null,
          createdAt: input.now,
          lastSeenAt: input.now,
          expiresAt: deviceExpiry(input.now),
        },
      });
      return { ok: true, householdId, memberId } as const;
    });
  }

  async ping(): Promise<void> {
    await this.db.$queryRaw`SELECT 1`;
  }

  async removeDevice(deviceId: string): Promise<void> {
    await this.db.device.deleteMany({ where: { id: deviceId } });
  }

  async findDevice(tokenHash: string): Promise<DeviceInfo | null> {
    const device = await this.db.device.findUnique({ where: { tokenHash } });
    return device
      ? {
          id: device.id,
          householdId: device.householdId,
          memberId: device.memberId,
          expiresAt: device.expiresAt,
          lastSeenAt: device.lastSeenAt,
        }
      : null;
  }

  async listDevices(householdId: string): Promise<DeviceListItem[]> {
    const rows = await this.db.device.findMany({ where: { householdId } });
    return rows
      .map((d) => ({
        id: d.id,
        memberId: d.memberId,
        label: d.label,
        createdAt: d.createdAt,
        lastSeenAt: d.lastSeenAt,
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  }

  async touchDevice(deviceId: string, now: string): Promise<void> {
    await this.db.device.updateMany({ where: { id: deviceId }, data: { lastSeenAt: now, expiresAt: deviceExpiry(now) } });
  }

  async revokeRemovedMembersDevices(householdId: string): Promise<number> {
    const removed = await this.db.member.findMany({
      where: { householdId, deletedAt: { not: null } },
      select: { id: true },
    });
    if (removed.length === 0) {
      return 0;
    }
    const result = await this.db.device.deleteMany({
      where: { householdId, memberId: { in: removed.map((m) => m.id) } },
    });
    return result.count;
  }

  async savePushSubscription(input: SavePushSubscriptionInput): Promise<void> {
    await this.db.$transaction(async (tx) => {
      // A browser endpoint belongs to one device: a new sign-in in the same browser takes it over.
      // Deliberately not scoped to the household. The endpoint column is unique, and the same browser
      // joining a second household is the normal reason for a clash. The endpoint URL is itself the
      // push service's secret capability, so a stranger cannot guess it (see docs/PLAN.md).
      await tx.pushSubscription.deleteMany({ where: { endpoint: input.endpoint, deviceId: { not: input.deviceId } } });
      const device = await tx.device.findUnique({ where: { id: input.deviceId }, select: { id: true } });
      if (!device) {
        return;
      }
      const data = {
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        prefs: input.prefs as unknown as Prisma.InputJsonValue,
        updatedAt: input.now,
      };
      await tx.pushSubscription.upsert({
        where: { deviceId: input.deviceId },
        create: { deviceId: input.deviceId, createdAt: input.now, ...data },
        update: data,
      });
    });
  }

  async removePushSubscription(deviceId: string): Promise<void> {
    await this.db.pushSubscription.deleteMany({ where: { deviceId } });
  }

  async removePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    await this.db.pushSubscription.deleteMany({ where: { endpoint } });
  }

  async listPushSubscriptions(householdId: string): Promise<PushSubscriptionRow[]> {
    const rows = await this.db.pushSubscription.findMany({
      where: { device: { householdId } },
      include: { device: { select: { memberId: true } } },
      orderBy: { deviceId: 'asc' },
    });
    return rows.map((r) => ({
      deviceId: r.deviceId,
      memberId: r.device.memberId,
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      prefs: r.prefs as unknown as PushPrefs,
    }));
  }

  async listPushHouseholds(): Promise<string[]> {
    const rows = await this.db.device.findMany({
      where: { push: { isNot: null } },
      select: { householdId: true },
      distinct: ['householdId'],
      orderBy: { householdId: 'asc' },
    });
    return rows.map((r) => r.householdId);
  }

  async claimReminder(householdId: string, key: string, now: string): Promise<boolean> {
    const cutoff = new Date(Date.parse(now) - REMINDER_KEEP_MS).toISOString();
    await this.db.pushReminder.deleteMany({ where: { householdId, sentAt: { lt: cutoff } } });
    // The primary key makes this atomic: only one concurrent caller inserts the row.
    const result = await this.db.pushReminder.createMany({
      data: [{ householdId, key, sentAt: now }],
      skipDuplicates: true,
    });
    return result.count === 1;
  }

  async releaseReminder(householdId: string, key: string): Promise<void> {
    await this.db.pushReminder.deleteMany({ where: { householdId, key } });
  }

  async getRecords(householdId: string, since: number): Promise<RecordsPage> {
    return this.db.$transaction(async (tx) => readPage(tx, householdId, since));
  }

  async upsertRecords(
    householdId: string,
    records: LedgerRecords,
    _now: string,
  ): Promise<{ changed: number; cursor: number }> {
    void _now;
    const total =
      records.households.length +
      records.members.length +
      records.expenses.length +
      records.settlements.length +
      records.recurring.length;
    return this.db.$transaction(async (tx) => {
      // Reserving revs up front also locks the household row, so concurrent pushes queue up.
      const house = await tx.household.update({
        where: { id: householdId },
        data: { counter: { increment: Math.max(total, 0) } },
        select: { counter: true },
      });
      let next = house.counter - total;
      let changed = 0;
      const take = <T extends Existing>(existing: T | null, incoming: T): T | null => {
        if (!existing) {
          return incoming;
        }
        const winner = pickNewer(existing, incoming);
        return winner === existing || sameRecord(winner, existing) ? null : winner;
      };

      for (const incoming of records.households) {
        const existing = await tx.household.findUnique({ where: { id: incoming.id } });
        const old = existing?.hasRecord ? householdFromRow(existing) : null;
        const winner = take<Existing & typeof incoming>(old, incoming);
        if (winner) {
          const { id, ...data } = householdToRow(winner, ++next);
          await tx.household.update({ where: { id }, data });
          changed += 1;
        }
      }
      for (const incoming of records.members) {
        const existing = await tx.member.findUnique({ where: { id: incoming.id } });
        const winner = take(existing ? memberFromRow(existing) : null, incoming);
        if (winner) {
          const row = memberToRow(winner, ++next);
          await tx.member.upsert({ where: { id: row.id }, create: row, update: row });
          changed += 1;
        }
      }
      for (const incoming of records.expenses) {
        const existing = await tx.expense.findUnique({ where: { id: incoming.id }, include: { shares: true } });
        const winner = take(existing ? expenseFromRow(existing) : null, incoming);
        if (winner) {
          const row = expenseToRow(winner, ++next);
          const shares = sharesToRows(winner);
          await tx.expense.upsert({
            where: { id: row.id },
            create: { ...row, shares: { create: shares } },
            update: { ...row, shares: { deleteMany: {}, create: shares } },
          });
          changed += 1;
        }
      }
      for (const incoming of records.settlements) {
        const existing = await tx.settlement.findUnique({ where: { id: incoming.id } });
        const winner = take(existing ? settlementFromRow(existing) : null, incoming);
        if (winner) {
          const row = settlementToRow(winner, ++next);
          await tx.settlement.upsert({ where: { id: row.id }, create: row, update: row });
          changed += 1;
        }
      }
      for (const incoming of records.recurring) {
        const existing = await tx.recurring.findUnique({ where: { id: incoming.id } });
        const winner = take(existing ? recurringFromRow(existing) : null, incoming);
        if (winner) {
          const row = recurringToRow(winner, ++next);
          await tx.recurring.upsert({ where: { id: row.id }, create: row, update: row });
          changed += 1;
        }
      }
      return { changed, cursor: house.counter };
    });
  }
}

async function readPage(tx: Tx, householdId: string, since: number): Promise<RecordsPage> {
  const house = await tx.household.findUnique({ where: { id: householdId } });
  const records = emptyRecords();
  if (!house) {
    return { records, cursor: 0 };
  }
  const where = { householdId, rev: { gt: since } };
  if (house.hasRecord && house.rev > since) {
    records.households.push(householdFromRow(house));
  }
  records.members = (await tx.member.findMany({ where })).map(memberFromRow);
  records.expenses = (await tx.expense.findMany({ where, include: { shares: true } })).map(expenseFromRow);
  records.settlements = (await tx.settlement.findMany({ where })).map(settlementFromRow);
  records.recurring = (await tx.recurring.findMany({ where })).map(recurringFromRow);
  return { records, cursor: house.counter };
}
