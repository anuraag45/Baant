// Two-client check of the sharing API against a running server (no database needed).
// Usage: node scripts/sync-smoke.mjs [baseUrl]   (default http://localhost:3000)
const base = process.argv[2] ?? 'http://localhost:3000';
const ts = (m) => new Date(Date.UTC(2025, 5, 1, 10, m)).toISOString();

async function api(path, { token, body, method = 'POST' } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
}

function check(label, condition) {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition) process.exitCode = 1;
}

const hid = `smoke-${Date.now()}`;
const created = await api('/api/households', { body: { householdId: hid, name: 'Smoke flat', memberId: 'm1' } });
check('create household', created.ok === true && created.data.deviceToken.startsWith('bd_'));
const a = created.data;

const records = {
  households: [{ id: hid, name: 'Smoke flat', currency: 'INR', createdAt: ts(0), updatedAt: ts(0) }],
  members: [
    { id: 'm1', householdId: hid, name: 'Aman', createdAt: ts(0), updatedAt: ts(0) },
    { id: 'm2', householdId: hid, name: 'Riya', createdAt: ts(0), updatedAt: ts(0) },
  ],
};
const pushedA = await api('/api/sync', { token: a.deviceToken, body: { since: 0, records } });
check('client A pushes members', pushedA.ok === true && pushedA.data.records.members.length === 2);

const peek = await api('/api/invites/peek', { body: { token: a.inviteToken } });
check('invite peek lists people', peek.ok === true && peek.data.members.length === 2);
const redeemed = await api('/api/invites/redeem', { body: { token: a.inviteToken, memberId: 'm2' } });
check('client B redeems invite', redeemed.ok === true && redeemed.data.memberId === 'm2');
const b = redeemed.data;
const again = await api('/api/invites/redeem', { body: { token: a.inviteToken, memberId: 'm2' } });
check('same person cannot join twice', again.ok === false && again.reason === 'member_taken');

const expense = {
  id: 'e1', householdId: hid, date: '2025-06-01', note: 'Cylinder', amountPaise: 135000, paidBy: 'm2',
  shares: [{ memberId: 'm1', paise: 67500 }, { memberId: 'm2', paise: 67500 }],
  categoryId: 'utilities', source: 'manual', createdAt: ts(5), updatedAt: ts(5),
};
const pushedB = await api('/api/sync', { token: b.deviceToken, body: { since: b.cursor, records: { expenses: [expense] } } });
check('client B pushes an expense', pushedB.ok === true && pushedB.data.records.expenses.length === 1);

const pulledA = await api(`/api/sync?since=${pushedA.data.cursor}`, { token: a.deviceToken, method: 'GET' });
check('client A pulls it', pulledA.ok === true && pulledA.data.records.expenses[0]?.id === 'e1');

const deleted = { ...expense, updatedAt: ts(9), deletedAt: ts(9) };
await api('/api/sync', { token: a.deviceToken, body: { since: pulledA.data.cursor, records: { expenses: [deleted] } } });
const pulledB = await api(`/api/sync?since=${pushedB.data.cursor}`, { token: b.deviceToken, method: 'GET' });
check('delete reaches client B', pulledB.data.records.expenses[0]?.deletedAt === ts(9));

const bad = await api('/api/sync', { token: 'bd_AAAAAAAAAAAAAAAAAAAAAA', body: { since: 0 } });
check('wrong token is rejected', bad.status === 401);
