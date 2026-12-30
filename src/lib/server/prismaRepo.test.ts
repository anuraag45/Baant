import type { PrismaClient } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { PrismaRepo } from './prismaRepo';
import {
  expenseFromRow,
  expenseToRow,
  recurringFromRow,
  recurringToRow,
  settlementFromRow,
  settlementToRow,
  sharesToRows,
  toNumber,
} from './prismaMap';
import { at, expense, member, records } from './testkit';
import type { Recurring, Settlement } from '@/lib/ledger/model';

describe('prisma mapping', () => {
  it('stores money as BigInt paise and round trips an expense', () => {
    const e = expense('e1', 12_345, at(1), { recurringId: 'r1', importKey: 'imp:2025-06-01:1000:abc:1', source: 'import' });
    const row = expenseToRow(e, 7);
    expect(row.amountPaise).toBe(12_345n);
    expect(row.rev).toBe(7);
    const back = expenseFromRow({ ...row, shares: sharesToRows(e) });
    expect(back).toEqual(e);
  });

  it('omits null optionals and keeps tombstones', () => {
    const e = expense('e1', 1000, at(1), { deletedAt: at(2), updatedAt: at(2) });
    const back = expenseFromRow({ ...expenseToRow(e, 1), shares: sharesToRows(e) });
    expect(back.deletedAt).toBe(at(2));
    expect('recurringId' in back).toBe(false);
    expect('importKey' in back).toBe(false);
  });

  it('round trips settlements and recurring bills', () => {
    const s: Settlement = { id: 's1', householdId: 'h1', from: 'm2', to: 'm1', paise: 50_000, date: '2025-06-02', method: 'upi', createdAt: at(1), updatedAt: at(1) };
    expect(settlementFromRow(settlementToRow(s, 1))).toEqual(s);
    const r: Recurring = {
      id: 'r1', householdId: 'h1', name: 'Rent', amountPaise: 2_400_000, anchorDay: 5, nextDue: '2025-07-05', interval: 'monthly',
      paidBy: 'm1', split: { mode: 'exact', paise: [{ memberId: 'm1', paise: 1_200_000 }, { memberId: 'm2', paise: 1_200_000 }] },
      categoryId: 'rent', createdAt: at(1), updatedAt: at(1),
    };
    expect(recurringFromRow(recurringToRow(r, 1))).toEqual(r);
  });

  it('refuses amounts beyond safe integers', () => {
    expect(() => toNumber(2n ** 60n)).toThrow();
  });
});

describe('PrismaRepo with a mocked client', () => {
  it('reserves revs and writes only changed members', async () => {
    const memberUpsert = vi.fn();
    const tx = {
      household: { update: vi.fn().mockResolvedValue({ counter: 10 }) },
      member: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ ...member('m2', 'Riya'), upiId: null, phone: null, rev: 3, updatedAt: at(5) }),
        upsert: memberUpsert,
      },
    };
    const db = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
    const repo = new PrismaRepo(db);
    const result = await repo.upsertRecords(
      'h1',
      records({ members: [member('m1', 'Aman', 'h1', at(1)), member('m2', 'Old Riya', 'h1', at(1))] }),
      at(9),
    );
    expect(result).toEqual({ changed: 1, cursor: 10 });
    expect(tx.household.update).toHaveBeenCalledWith(expect.objectContaining({ data: { counter: { increment: 2 } } }));
    expect(memberUpsert).toHaveBeenCalledTimes(1);
    expect(memberUpsert.mock.calls[0]?.[0].create).toMatchObject({ id: 'm1', rev: 9 });
  });

  it('finds a device by token hash', async () => {
    const db = { device: { findUnique: vi.fn().mockResolvedValue({ id: 'd1', householdId: 'h1', memberId: 'm1', tokenHash: 'x' }) } } as unknown as PrismaClient;
    expect(await new PrismaRepo(db).findDevice('x')).toEqual({ id: 'd1', householdId: 'h1', memberId: 'm1' });
  });

  it('turns a unique violation on (householdId, memberId) into member_taken', async () => {
    const db = {
      $transaction: vi.fn().mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' })),
    } as unknown as PrismaClient;
    const result = await new PrismaRepo(db).redeemInvite({
      inviteTokenHash: 'h',
      claim: { memberId: 'm1' },
      deviceTokenHash: 'd',
      now: at(0),
    });
    expect(result).toEqual({ ok: false, reason: 'member_taken' });
  });

  it('removes a device by id', async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const db = { device: { deleteMany } } as unknown as PrismaClient;
    await new PrismaRepo(db).removeDevice('d1');
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });
});
