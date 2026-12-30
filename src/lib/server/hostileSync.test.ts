import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { groupNets } from '@/lib/core/splits';
import { FileRepo } from './fileRepo';
import { handleCreateHousehold, handleCreateInvite, handleLeave, handleSync, type Deps } from './handlers';
import { createLimiter } from './limiter';
import { MAX_CLOCK_SKEW_MS } from './validate';
import { at, expense, house, member, records } from './testkit';

let dir: string;
let deps: Deps;
let clock = 0;
let token = '';

const auth = () => `Bearer ${token}`;
const ok = (r: { body: { ok: boolean } }) => r.body.ok;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-hostile-'));
  clock = 0;
  deps = { repo: new FileRepo(dir), now: () => at(clock) };
  const created = await handleCreateHousehold({ householdId: 'h1', name: 'Flat', memberId: 'm1' }, deps);
  if (!created.body.ok) {
    throw new Error('setup failed');
  }
  token = created.body.data.deviceToken;
  const first = await handleSync(
    auth(),
    { records: records({ households: [house()], members: [member('m1', 'A'), member('m2', 'B')] }) },
    deps,
  );
  expect(ok(first)).toBe(true);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('future timestamps', () => {
  it('rejects updatedAt far past the server clock and stores nothing', async () => {
    const future = '2031-01-01T00:00:00.000Z';
    const reply = await handleSync(auth(), { records: records({ expenses: [expense('e1', 1000, future)] }) }, deps);
    expect(reply).toMatchObject({ status: 400, body: { ok: false, reason: 'clock_skew' } });
    const pulled = await handleSync(auth(), {}, deps);
    expect(pulled.body.ok && pulled.body.data.records.expenses).toEqual([]);
  });

  it('rejects a far-future deletedAt and createdAt', async () => {
    const future = '2031-01-01T00:00:00.000Z';
    const tomb = expense('e1', 1000, at(0), { deletedAt: future });
    expect((await handleSync(auth(), { records: records({ expenses: [tomb] }) }, deps)).status).toBe(400);
    const born = expense('e2', 1000, at(0), { createdAt: future });
    expect((await handleSync(auth(), { records: records({ expenses: [born] }) }, deps)).status).toBe(400);
  });

  it('accepts ordinary skew and a later honest edit still wins over it', async () => {
    const skewed = at(MAX_CLOCK_SKEW_MS / 60_000 - 1);
    expect(ok(await handleSync(auth(), { records: records({ expenses: [expense('e1', 1000, skewed)] }) }, deps))).toBe(true);
    clock = 30;
    const edit = expense('e1', 2000, at(30));
    expect(ok(await handleSync(auth(), { records: records({ expenses: [edit] }) }, deps))).toBe(true);
    const pulled = await handleSync(auth(), {}, deps);
    expect(pulled.body.ok && pulled.body.data.records.expenses[0]?.amountPaise).toBe(2000);
  });

  it('a rejected future push cannot lock a record against a later legitimate edit', async () => {
    await handleSync(auth(), { records: records({ expenses: [expense('e1', 1000, '2031-01-01T00:00:00.000Z')] }) }, deps);
    clock = 10;
    expect(ok(await handleSync(auth(), { records: records({ expenses: [expense('e1', 1500, at(10))] }) }, deps))).toBe(true);
    clock = 20;
    const del = expense('e1', 1500, at(10), { updatedAt: at(20), deletedAt: at(20) });
    expect(ok(await handleSync(auth(), { records: records({ expenses: [del] }) }, deps))).toBe(true);
    const pulled = await handleSync(auth(), {}, deps);
    expect(pulled.body.ok && pulled.body.data.records.expenses[0]?.deletedAt).toBe(at(20));
  });
});

describe('foreign member ids', () => {
  it('rejects an expense paid by a stranger', async () => {
    const e = expense('e1', 1000, at(0), { paidBy: 'ghost' });
    expect(await handleSync(auth(), { records: records({ expenses: [e] }) }, deps)).toMatchObject({
      status: 400,
      body: { ok: false, reason: 'bad_reference' },
    });
  });

  it('rejects a share for a stranger', async () => {
    const e = expense('e1', 1000, at(0), {
      shares: [
        { memberId: 'm1', paise: 500 },
        { memberId: 'ghost', paise: 500 },
      ],
    });
    expect((await handleSync(auth(), { records: records({ expenses: [e] }) }, deps)).status).toBe(400);
  });

  it('rejects settlements and recurring bills naming strangers', async () => {
    const s = {
      id: 's1', householdId: 'h1', from: 'm1', to: 'ghost', paise: 100, date: '2025-06-01',
      method: 'cash' as const, createdAt: at(0), updatedAt: at(0),
    };
    expect((await handleSync(auth(), { records: records({ settlements: [s] }) }, deps)).status).toBe(400);
    const r = {
      id: 'r1', householdId: 'h1', name: 'Rent', amountPaise: 1000, anchorDay: 1, nextDue: '2025-07-01',
      interval: 'monthly' as const, paidBy: 'm1', split: { mode: 'equal' as const, memberIds: ['m1', 'ghost'] },
      categoryId: 'rent' as const, createdAt: at(0), updatedAt: at(0),
    };
    expect((await handleSync(auth(), { records: records({ recurring: [r] }) }, deps)).status).toBe(400);
  });

  it('accepts a new member and an expense that uses them in the same push', async () => {
    const e = expense('e1', 1000, at(0), {
      shares: [
        { memberId: 'm1', paise: 500 },
        { memberId: 'm3', paise: 500 },
      ],
    });
    const reply = await handleSync(auth(), { records: records({ members: [member('m3', 'C')], expenses: [e] }) }, deps);
    expect(ok(reply)).toBe(true);
  });

  it('leaves balances with only real members after a rejected push', async () => {
    await handleSync(auth(), { records: records({ expenses: [expense('e1', 1000, at(0), { paidBy: 'ghost' })] }) }, deps);
    const pulled = await handleSync(auth(), {}, deps);
    if (!pulled.body.ok) {
      throw new Error('pull failed');
    }
    const { members, expenses, settlements } = pulled.body.data.records;
    const nets = groupNets(
      members.map((m) => m.id),
      expenses.map((e) => ({ paidBy: e.paidBy, shares: e.shares.map((x) => ({ personId: x.memberId, paise: x.paise })) })),
      settlements.map((x) => ({ from: x.from, to: x.to, paise: x.paise })),
    );
    expect(Object.keys(nets)).not.toContain('ghost');
  });
});

describe('hostile shapes', () => {
  it('rejects a cursor past the counter without error and returns nothing new', async () => {
    const reply = await handleSync(auth(), { since: 9_999_999 }, deps);
    expect(reply.body.ok && reply.body.data.records.members).toEqual([]);
  });

  it('rejects negative, fractional and non-numeric cursors', async () => {
    for (const since of [-1, 1.5, 'x', null]) {
      expect((await handleSync(auth(), { since }, deps)).status).toBe(400);
    }
  });

  it('rejects other households, bad types and oversized batches', async () => {
    const other = expense('e1', 1000, at(0), { householdId: 'h2' });
    expect((await handleSync(auth(), { records: records({ expenses: [other] }) }, deps)).status).toBe(401);
    expect((await handleSync(auth(), { records: { expenses: 'nope' } }, deps)).status).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => expense(`x${i}`, 100, at(0)));
    expect((await handleSync(auth(), { records: records({ expenses: many }) }, deps)).status).toBe(413);
  });

  it('rejects shares that do not add up and unsafe amounts', async () => {
    const bad = expense('e1', 1000, at(0), { shares: [{ memberId: 'm1', paise: 1 }] });
    expect((await handleSync(auth(), { records: records({ expenses: [bad] }) }, deps)).status).toBe(400);
    const huge = expense('e2', Number.MAX_SAFE_INTEGER + 2, at(0));
    expect((await handleSync(auth(), { records: records({ expenses: [huge] }) }, deps)).status).toBeGreaterThanOrEqual(400);
  });

  it('does not accept a prototype-polluting key as a record', async () => {
    const reply = await handleSync(auth(), JSON.parse('{"records":{"__proto__":{"admin":true}}}'), deps);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    expect(reply.status === 200 || reply.status === 400).toBe(true);
  });
});

describe('device limits and leaving', () => {
  it('limits sync and invite creation per device', async () => {
    const limited = { ...deps, deviceLimiter: createLimiter(3, 60_000) };
    for (let i = 0; i < 3; i++) {
      expect(ok(await handleSync(auth(), {}, limited))).toBe(true);
    }
    expect((await handleSync(auth(), {}, limited)).status).toBe(429);
    expect((await handleCreateInvite(auth(), {}, limited)).status).toBe(429);
  });

  it('revokes only the leaving device token', async () => {
    const invite = await handleCreateInvite(auth(), {}, deps);
    expect(ok(invite)).toBe(true);
    expect(ok(await handleLeave(auth(), deps))).toBe(true);
    expect((await handleSync(auth(), {}, deps)).status).toBe(401);
    expect((await handleLeave(auth(), deps)).status).toBe(401);
  });
});

describe('member claim uniqueness', () => {
  it('lets only one of two concurrent redeems claim the same member', async () => {
    const created = await handleCreateInvite(auth(), { multiUse: true }, deps);
    if (!created.body.ok) {
      throw new Error('invite failed');
    }
    const { handleRedeem } = await import('./handlers');
    const body = { token: created.body.data.inviteToken, memberId: 'm2' };
    const results = await Promise.all([handleRedeem(body, deps), handleRedeem(body, deps), handleRedeem(body, deps)]);
    expect(results.filter((r) => r.body.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.body.ok && r.body.reason === 'member_taken')).toHaveLength(2);
  });
});
