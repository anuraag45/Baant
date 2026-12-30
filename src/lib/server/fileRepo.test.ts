import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileRepo } from './fileRepo';
import { describeRepoContract } from './repoContract';
import { hashToken, newToken } from './tokens';
import { T0, at, expense, house, member, records } from './testkit';

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-file-'));
  return { dir, repo: new FileRepo(dir), teardown: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

describe('FileRepo', () => {
  describeRepoContract(async () => tempRepo());

  it('never stores raw tokens', async () => {
    const { dir, repo, teardown } = tempRepo();
    try {
      const device = newToken('device');
      const invite = newToken('invite');
      await repo.createHousehold({
        householdId: 'h1',
        name: 'Flat 4B',
        deviceTokenHash: hashToken(device),
        memberId: 'm1',
        inviteTokenHash: hashToken(invite),
        now: T0,
      });
      const text = fs.readFileSync(path.join(dir, 'ledger.json'), 'utf8');
      expect(text).not.toContain(device);
      expect(text).not.toContain(invite);
      expect(text).toContain(hashToken(device));
    } finally {
      teardown();
    }
  });

  it('writes one versioned file atomically under overlapping writes', async () => {
    const { dir, repo, teardown } = tempRepo();
    try {
      await repo.createHousehold({
        householdId: 'h1',
        name: 'Flat 4B',
        deviceTokenHash: hashToken(newToken('device')),
        memberId: 'm1',
        inviteTokenHash: hashToken(newToken('invite')),
        now: T0,
      });
      await repo.upsertRecords('h1', records({ households: [house()], members: [member('m1', 'Aman')] }), T0);
      await Promise.all(
        Array.from({ length: 25 }, (_, i) => repo.upsertRecords('h1', records({ expenses: [expense(`e${i}`, 1000 + i, at(i))] }), at(i))),
      );
      expect(JSON.parse(fs.readFileSync(path.join(dir, 'ledger.json'), 'utf8')).version).toBe(1);
      expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    } finally {
      teardown();
    }
  });
});
