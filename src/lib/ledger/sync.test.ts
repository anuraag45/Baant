import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as createHouseholdRoute } from '@/app/api/households/route';
import { POST as inviteRoute } from '@/app/api/invites/route';
import { POST as peekRoute } from '@/app/api/invites/peek/route';
import { POST as redeemRoute } from '@/app/api/invites/redeem/route';
import { GET as syncGet, POST as syncPost } from '@/app/api/sync/route';
import {
  addExpense,
  addMember,
  addSettlement,
  createHousehold,
  deleteExpense,
  editExpense,
  quickIou,
} from './actions';
import { mergeLedgers, sharedRecords } from './merge';
import { emptyState, type LedgerState } from './model';
import { netBalances } from './selectors';
import {
  createSyncEngine,
  findOverwritten,
  pendingCount,
  type ConflictNote,
  syncErrorMessage,
  type SyncConfig,
  type SyncEngine,
} from './sync';

/** Two or three simulated phones talking to the real API routes backed by the real FileRepo. */

type Handler = (request: Request) => Promise<Response>;

const ROUTES: Record<string, Handler> = {
  '/api/households': createHouseholdRoute,
  '/api/invites': inviteRoute,
  '/api/invites/peek': peekRoute,
  '/api/invites/redeem': redeemRoute,
};

let dir: string;
let minute = 0;
const T = () => new Date(Date.parse('2025-06-01T10:00:00.000Z') + minute * 60_000).toISOString();
let online = true;

const serverFetch: typeof fetch = async (input, init) => {
  if (!online) {
    throw new TypeError('network down');
  }
  const url = new URL(String(input), 'http://baant.test');
  const request = new Request(url, init);
  if (url.pathname === '/api/sync') {
    return init?.method === 'POST' ? syncPost(request) : syncGet(request);
  }
  const handler = ROUTES[url.pathname];
  if (!handler) {
    return new Response('not found', { status: 404 });
  }
  return handler(request);
};

type Phone = {
  engine: SyncEngine;
  state: () => LedgerState;
  edit: (change: (s: LedgerState) => LedgerState) => void;
  config: () => SyncConfig | null;
  tamperToken: () => void;
};

function phone(onConflicts?: (notes: ConflictNote[]) => void): Phone {
  let state = emptyState();
  let config: SyncConfig | null = null;
  const engine = createSyncEngine({
    fetchFn: serverFetch,
    now: T,
    onConflicts,
    getState: () => state,
    updateState: (change) => {
      state = change(state);
    },
    getConfig: () => config,
    setConfig: (next) => {
      config = next;
    },
  });
  return {
    engine,
    state: () => state,
    edit: (change) => {
      state = change(state);
    },
    config: () => config,
    tamperToken: () => {
      if (config) config = { ...config, deviceToken: 'bd_AAAAAAAAAAAAAAAAAAAAAA' };
    },
  };
}

function tokenOf(url: string): string {
  return url.slice(url.lastIndexOf('/') + 1);
}

function households(state: LedgerState) {
  return state.households.filter((h) => h.kind !== 'iou');
}

/** Shared records of the main household, ready to compare between phones. */
function shared(state: LedgerState) {
  const id = households(state)[0]!.id;
  const r = mergeLedgers(sharedRecords(state), { households: [], members: [], expenses: [], settlements: [], recurring: [] });
  return {
    h: r.households.filter((x) => x.id === id),
    m: r.members.filter((x) => x.householdId === id),
    e: r.expenses.filter((x) => x.householdId === id),
    s: r.settlements.filter((x) => x.householdId === id),
    r: r.recurring.filter((x) => x.householdId === id),
  };
}

async function syncOk(p: Phone) {
  const result = await p.engine.sync();
  expect(result.ok).toBe(true);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-sync-'));
  process.env.DATA_DIR = dir;
  delete (globalThis as { __baantRepo?: unknown }).__baantRepo;
  minute = 0;
  online = true;
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete (globalThis as { __baantRepo?: unknown }).__baantRepo;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Aman starts a flat with Riya and Meera on phone A and shares it. */
async function startFlat(onConflicts?: (notes: ConflictNote[]) => void) {
  const a = phone(onConflicts);
  let householdId = '';
  let amanId = '';
  let riyaId = '';
  a.edit((s) => {
    const created = createHousehold(s, { name: 'Flat 4B', myName: 'Aman' }, { now: T() });
    householdId = created.household.id;
    amanId = created.me!.id;
    let next = created.state;
    const riya = addMember(next, { householdId, name: 'Riya' }, { now: T() });
    riyaId = riya.member.id;
    next = addMember(riya.state, { householdId, name: 'Meera' }, { now: T() }).state;
    return addExpense(next, { householdId, date: '2025-06-01', note: 'Groceries', amountPaise: 90_000, paidBy: amanId, split: { mode: 'equal', memberIds: [] }, categoryId: 'groceries' }, { now: T(), id: 'e-groceries' }).state;
  });
  minute += 1;
  const shareResult = await a.engine.startSharing({ householdId, name: 'Flat 4B', memberId: amanId });
  expect(shareResult.ok).toBe(true);
  const inviteUrl = shareResult.ok ? shareResult.data.inviteUrl : '';
  expect(inviteUrl).toMatch(/^http:\/\/baant\.test\/join\/bi_/);
  return { a, householdId, amanId, riyaId, token: tokenOf(inviteUrl) };
}

describe('sharing flow', () => {
  it('creates a household, redeems the invite and syncs an expense from a second phone', async () => {
    const { a, householdId, riyaId, token } = await startFlat();

    const b = phone();
    const peek = await b.engine.peek(token);
    expect(peek.ok && peek.data.members.map((m) => [m.name, m.taken]).sort()).toEqual([
      ['Aman', true],
      ['Meera', false],
      ['Riya', false],
    ]);
    const joined = await b.engine.join(token, { memberId: riyaId });
    expect(joined).toEqual({ ok: true, data: { householdId } });
    expect(b.state().deviceMemberId).toBe(riyaId);
    expect(b.state().expenses.map((e) => e.id)).toEqual(['e-groceries']);

    minute += 5;
    b.edit((s) => addExpense(s, { householdId, date: '2025-06-02', note: 'Cylinder', amountPaise: 135_000, paidBy: riyaId, split: { mode: 'equal', memberIds: [] }, categoryId: 'utilities' }, { now: T(), id: 'e-cylinder' }).state);
    expect(pendingCount(b.state(), b.config())).toBe(1);
    await syncOk(b);
    expect(pendingCount(b.state(), b.config())).toBe(0);

    await syncOk(a);
    expect(a.state().expenses.map((e) => e.id).sort()).toEqual(['e-cylinder', 'e-groceries']);
    expect(shared(a.state())).toEqual(shared(b.state()));
  });

  it('refuses the same person twice and reuses nothing from a single-use invite', async () => {
    const { a, riyaId, token } = await startFlat();
    expect((await phone().engine.join(token, { memberId: riyaId })).ok).toBe(true);
    const second = await phone().engine.join(token, { memberId: riyaId });
    expect(second).toEqual({ ok: false, reason: 'member_taken' });

    const invite = await a.engine.newInvite(false);
    expect(invite.ok).toBe(true);
    const single = invite.ok ? tokenOf(invite.data.inviteUrl) : '';
    expect((await phone().engine.join(single, { newMemberName: 'Sam' })).ok).toBe(true);
    expect(await phone().engine.join(single, { newMemberName: 'Tia' })).toEqual({ ok: false, reason: 'used' });
  });
});

describe('convergence', () => {
  it('three phones converge after concurrent offline edits, a delete and a new member', async () => {
    const { a, householdId, amanId, riyaId, token } = await startFlat();
    const b = phone();
    await b.engine.join(token, { memberId: riyaId });
    const c = phone();
    const joinedC = await c.engine.join(token, { newMemberName: 'Sam' });
    expect(joinedC.ok).toBe(true);
    const samId = c.state().deviceMemberId!;
    expect(samId).not.toBe('');

    // Everyone starts from the same ledger. Sam is a new member A does not know about yet.
    await syncOk(a);
    await syncOk(b);
    expect(a.state().members.map((m) => m.name).sort()).toEqual(['Aman', 'Meera', 'Riya', 'Sam']);

    // Offline period: all three edit at once.
    online = false;
    minute += 10;
    a.edit((s) => editExpense(s, 'e-groceries', { note: 'Groceries (Aman edit)' }, { now: T() }));
    minute += 10;
    b.edit((s) => editExpense(s, 'e-groceries', { amountPaise: 100_000, split: { mode: 'equal', memberIds: [] } }, { now: T() }));
    b.edit((s) => addExpense(s, { householdId, date: '2025-06-03', note: 'Wifi', amountPaise: 80_000, paidBy: riyaId, split: { mode: 'equal', memberIds: [] }, categoryId: 'internet' }, { now: T(), id: 'e-wifi' }).state);
    minute += 1;
    a.edit((s) => addExpense(s, { householdId, date: '2025-06-03', note: 'Chai', amountPaise: 6_000, paidBy: amanId, split: { mode: 'equal', memberIds: [] }, categoryId: 'food' }, { now: T(), id: 'e-chai' }).state);
    c.edit((s) => addExpense(s, { householdId, date: '2025-06-04', note: 'Auto', amountPaise: 12_000, paidBy: samId, split: { mode: 'equal', memberIds: [] }, categoryId: 'travel' }, { now: T(), id: 'e-auto' }).state);
    c.edit((s) => deleteExpense(s, 'e-groceries', { now: T() }));
    expect((await a.engine.sync())).toEqual({ ok: false, reason: 'offline' });
    expect(pendingCount(a.state(), a.config())).toBeGreaterThan(0);

    // Back online, in an awkward order and twice around.
    online = true;
    minute += 5;
    for (const p of [c, a, b, c, a, b]) {
      await syncOk(p);
    }

    expect(shared(a.state())).toEqual(shared(b.state()));
    expect(shared(b.state())).toEqual(shared(c.state()));

    // C deleted groceries at the latest time, so the delete wins over earlier edits on A and B.
    const groceries = a.state().expenses.find((e) => e.id === 'e-groceries');
    expect(groceries?.deletedAt).toBeDefined();
    for (const p of [a, b, c]) {
      const live = p.state().expenses.filter((e) => !e.deletedAt).map((e) => e.id).sort();
      expect(live).toEqual(['e-auto', 'e-chai', 'e-wifi']);
      const nets = netBalances(p.state(), householdId);
      expect(Object.values(nets).reduce((x, y) => x + y, 0)).toBe(0);
    }
    expect(netBalances(a.state(), householdId)).toEqual(netBalances(c.state(), householdId));
    expect(pendingCount(a.state(), a.config())).toBe(0);
  });

  it('newer edit beats older edit regardless of sync order', async () => {
    const { a, riyaId, token } = await startFlat();
    const b = phone();
    await b.engine.join(token, { memberId: riyaId });
    minute += 10;
    a.edit((s) => editExpense(s, 'e-groceries', { note: 'older' }, { now: T() }));
    minute += 10;
    b.edit((s) => editExpense(s, 'e-groceries', { note: 'newer' }, { now: T() }));
    await syncOk(b);
    await syncOk(a);
    await syncOk(b);
    expect(a.state().expenses.find((e) => e.id === 'e-groceries')?.note).toBe('newer');
    expect(b.state().expenses.find((e) => e.id === 'e-groceries')?.note).toBe('newer');
  });

  it('tells the loser of a last-writer-wins clash, and stays quiet otherwise', async () => {
    const notes: ConflictNote[] = [];
    const { a, riyaId, token } = await startFlat((n) => notes.push(...n));
    const b = phone();
    await b.engine.join(token, { memberId: riyaId });
    minute += 10;
    a.edit((s) => editExpense(s, 'e-groceries', { note: 'older' }, { now: T() }));
    minute += 10;
    b.edit((s) => editExpense(s, 'e-groceries', { note: 'newer' }, { now: T() }));
    await syncOk(b);
    await syncOk(a);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ id: 'e-groceries', kind: 'expense', deleted: false });
    expect(notes[0]!.label).toContain('older');

    // A plain pull of someone else's edit, with nothing of mine waiting, is not a clash.
    minute += 10;
    b.edit((s) => editExpense(s, 'e-groceries', { note: 'later still' }, { now: T() }));
    await syncOk(b);
    await syncOk(a);
    expect(notes).toHaveLength(1);
  });

  it('flags a delete that replaced my edit', () => {
    const state = emptyState();
    const mine = { id: 'x', updatedAt: '2025-06-01T10:00:00.000Z', note: 'Dinner', amountPaise: 45000, householdId: 'h' };
    const remoteDeleted = { ...mine, updatedAt: '2025-06-01T10:05:00.000Z', deletedAt: '2025-06-01T10:05:00.000Z' };
    const withLocal = { ...state, expenses: [mine as never] };
    const notes = findOverwritten(
      withLocal,
      { households: [], members: [], settlements: [], recurring: [], expenses: [remoteDeleted as never] },
      new Map([['x', mine.updatedAt]]),
      'now',
    );
    expect(notes).toEqual([{ id: 'x', kind: 'expense', label: 'Dinner, ₹450', deleted: true, at: 'now' }]);
  });

  it('propagates a delete and a settlement', async () => {
    const { a, householdId, amanId, riyaId, token } = await startFlat();
    const b = phone();
    await b.engine.join(token, { memberId: riyaId });
    minute += 2;
    b.edit((s) => deleteExpense(s, 'e-groceries', { now: T() }));
    b.edit((s) => addSettlement(s, { householdId, from: riyaId, to: amanId, paise: 5_000, date: '2025-06-02', method: 'upi' }, { now: T() }).state);
    await syncOk(b);
    await syncOk(a);
    expect(a.state().expenses.find((e) => e.id === 'e-groceries')?.deletedAt).toBeDefined();
    expect(a.state().settlements).toHaveLength(1);
  });

  it('keeps private friend IOUs on the phone', async () => {
    const { a, householdId, amanId } = await startFlat();
    a.edit((s) => quickIou(s, { myName: 'Aman', friendName: 'Karan', amountPaise: 50_000, direction: 'lent', date: '2025-06-02' }, { now: T() }).state);
    minute += 1;
    await syncOk(a);
    const b = phone();
    const invite = await a.engine.newInvite(true);
    const token = invite.ok ? tokenOf(invite.data.inviteUrl) : '';
    await b.engine.join(token, { newMemberName: 'Sam' });
    expect(b.state().households.map((h) => h.id)).toEqual([householdId]);
    expect(b.state().members.some((m) => m.name === 'Karan')).toBe(false);
    expect(amanId).toBeTruthy();
  });

  it('joining replaces a phone-only group household but keeps its IOUs', async () => {
    const { token } = await startFlat();
    const c = phone();
    c.edit((s) => createHousehold(s, { name: 'My own flat', myName: 'Sam' }, { now: T() }).state);
    c.edit((s) => quickIou(s, { myName: 'Sam', friendName: 'Karan', amountPaise: 1_000, direction: 'borrowed', date: '2025-06-02' }, { now: T() }).state);
    await c.engine.join(token, { newMemberName: 'Sam' });
    expect(households(c.state()).map((h) => h.name)).toEqual(['Flat 4B']);
    expect(c.state().households.some((h) => h.kind === 'iou')).toBe(true);
  });
});

describe('failures stay friendly', () => {
  it('rejects a phone with a bad token', async () => {
    const { a } = await startFlat();
    a.tamperToken();
    const result = await a.engine.sync();
    expect(result).toEqual({ ok: false, reason: 'unauthorized' });
    expect(syncErrorMessage('unauthorized')).toMatch(/invite/);
  });

  it('reports not shared and offline without touching local data', async () => {
    const lone = phone();
    expect(await lone.engine.sync()).toEqual({ ok: false, reason: 'not_shared' });
    const { a } = await startFlat();
    const before = JSON.stringify(a.state());
    online = false;
    expect(await a.engine.sync()).toEqual({ ok: false, reason: 'offline' });
    expect(JSON.stringify(a.state())).toBe(before);
  });

  it('treats a server without sharing as unavailable', async () => {
    const lone = phone();
    const result = await createSyncEngine({
      fetchFn: async () => new Response('Not Found', { status: 404 }),
      now: T,
      getState: lone.state,
      updateState: lone.edit,
      getConfig: () => null,
      setConfig: () => undefined,
    }).startSharing({ householdId: 'h', name: 'x', memberId: 'm' });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('has a plain message for every failure', () => {
    for (const reason of ['offline', 'unauthorized', 'unavailable', 'rate_limited', 'too_large', 'exists', 'invalid_invite', 'expired', 'used', 'member_taken', 'unknown_member', 'not_shared', 'error', 'bad_input'] as const) {
      expect(syncErrorMessage(reason).length).toBeGreaterThan(10);
    }
  });
});
