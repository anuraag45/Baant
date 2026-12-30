import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LedgerRecords } from '@/lib/ledger/model';
import { pickNewer } from '@/lib/ledger/merge';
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
  PushSubscriptionRow,
  RecordsPage,
  RedeemInput,
  RedeemResult,
  SavePushSubscriptionInput,
} from './repo';

type Slot<T> = { rev: number; record: T };
type Table<T> = Record<string, Slot<T>>;
type Kind = keyof LedgerRecords;
const KINDS: Kind[] = ['households', 'members', 'expenses', 'settlements', 'recurring'];

type HouseholdData = {
  id: string;
  name: string;
  counter: number;
  tables: { [K in Kind]: Table<LedgerRecords[K][number]> };
};

type InviteRow = {
  householdId: string;
  tokenHash: string;
  expiresAt: string;
  multiUse: boolean;
  usedCount: number;
  forMemberId?: string | null;
  createdAt: string;
};

type DeviceRow = DeviceInfo & { tokenHash: string; createdAt: string; label?: string | null };

type PushRow = SavePushSubscriptionInput & { createdAt: string };

type Db = {
  version: 1;
  households: Record<string, HouseholdData>;
  invites: InviteRow[];
  devices: DeviceRow[];
  /** Added after the first release: files written before it do not have these. */
  push?: PushRow[];
  /** "householdId|key" to the time the reminder went out. */
  reminders?: Record<string, string>;
};

/** Sent-reminder markers older than this are forgotten. */
const REMINDER_KEEP_MS = 60 * 86_400_000;

const FILE_NAME = 'ledger.json';

/** One queue per file so overlapping requests in this process never interleave their writes. */
const queues = new Map<string, Promise<unknown>>();

function emptyDb(): Db {
  return { version: 1, households: {}, invites: [], devices: [] };
}

function emptyTables(): HouseholdData['tables'] {
  return { households: {}, members: {}, expenses: {}, settlements: {}, recurring: {} };
}

/**
 * Default storage: one JSON file in `.data/`. Each change is read, applied and written back
 * under a mutex, and written to a temp file then renamed so a crash never leaves half a file.
 * Fine for one server process (local, a VPS). Not for serverless hosting.
 */
export class FileRepo implements LedgerRepo {
  private readonly file: string;

  constructor(dir: string) {
    this.file = path.join(path.resolve(dir), FILE_NAME);
  }

  async ping(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.access(path.dirname(this.file), fs.constants.R_OK | fs.constants.W_OK);
  }

  private async read(): Promise<Db> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8')) as Db;
      return parsed.version === 1 ? parsed : emptyDb();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyDb();
      }
      throw error;
    }
  }

  private async write(db: Db): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(db), { mode: 0o600 });
    await fs.rename(temp, this.file);
  }

  /** Runs `work` on the current data while holding the lock. Writes only when `work` says it changed something. */
  private run<T>(work: (db: Db) => { result: T; dirty: boolean }): Promise<T> {
    const previous = queues.get(this.file) ?? Promise.resolve();
    const next = previous.then(async () => {
      const db = await this.read();
      const { result, dirty } = work(db);
      if (dirty) {
        await this.write(db);
      }
      return result;
    });
    queues.set(
      this.file,
      next.catch(() => undefined),
    );
    return next;
  }

  createHousehold(input: CreateHouseholdInput): Promise<CreateHouseholdResult> {
    return this.run<CreateHouseholdResult>((db) => {
      if (db.households[input.householdId]) {
        return { result: { ok: false, reason: 'exists' }, dirty: false };
      }
      db.households[input.householdId] = {
        id: input.householdId,
        name: input.name,
        counter: 0,
        tables: emptyTables(),
      };
      db.devices.push({
        id: randomUUID(),
        householdId: input.householdId,
        memberId: input.memberId,
        tokenHash: input.deviceTokenHash,
        label: input.deviceLabel ?? null,
        createdAt: input.now,
        lastSeenAt: input.now,
        expiresAt: deviceExpiry(input.now),
      });
      db.invites.push({
        householdId: input.householdId,
        tokenHash: input.inviteTokenHash,
        expiresAt: inviteExpiry(input.now),
        multiUse: true,
        usedCount: 0,
        createdAt: input.now,
      });
      return { result: { ok: true }, dirty: true };
    });
  }

  createInvite(input: CreateInviteInput): Promise<void> {
    return this.run((db) => {
      db.invites.push({
        householdId: input.householdId,
        tokenHash: input.tokenHash,
        expiresAt: inviteExpiry(input.now),
        multiUse: input.multiUse,
        usedCount: 0,
        forMemberId: input.forMemberId ?? null,
        createdAt: input.now,
      });
      return { result: undefined, dirty: true };
    });
  }

  peekInvite(inviteTokenHash: string, now: string): Promise<PeekResult> {
    return this.run<PeekResult>((db) => {
      const invite = db.invites.find((i) => i.tokenHash === inviteTokenHash);
      const house = invite ? db.households[invite.householdId] : undefined;
      if (!invite || !house) {
        return { result: { ok: false, reason: 'invalid' }, dirty: false };
      }
      const check = checkInvite(invite, now);
      if (!check.ok) {
        return { result: check, dirty: false };
      }
      return {
        result: {
          ok: true,
          householdName: house.tables.households[house.id]?.record.name ?? house.name,
          members: liveMembers(house).map((m) => ({
            id: m.id,
            name: m.name,
            // A phone whose token has expired no longer holds its person.
            taken: db.devices.some((d) => d.householdId === house.id && d.memberId === m.id && !isExpired(d, now)),
          })),
          ...(invite.forMemberId ? { moveMemberId: invite.forMemberId } : {}),
        },
        dirty: false,
      };
    });
  }

  redeemInvite(input: RedeemInput): Promise<RedeemResult> {
    return this.run<RedeemResult>((db) => {
      const invite = db.invites.find((i) => i.tokenHash === input.inviteTokenHash);
      const house = invite ? db.households[invite.householdId] : undefined;
      if (!invite || !house) {
        return { result: { ok: false, reason: 'invalid' }, dirty: false };
      }
      const check = checkInvite(invite, input.now);
      if (!check.ok) {
        return { result: check, dirty: false };
      }

      const moving = invite.forMemberId ?? null;
      if (moving && !('memberId' in input.claim && input.claim.memberId === moving)) {
        return { result: { ok: false, reason: 'invalid' }, dirty: false };
      }

      let memberId: string;
      if ('memberId' in input.claim) {
        memberId = input.claim.memberId;
        if (!liveMembers(house).some((m) => m.id === memberId)) {
          return { result: { ok: false, reason: 'unknown_member' }, dirty: false };
        }
        if (
          !moving &&
          db.devices.some((d) => d.householdId === house.id && d.memberId === memberId && !isExpired(d, input.now))
        ) {
          return { result: { ok: false, reason: 'member_taken' }, dirty: false };
        }
      } else {
        memberId = randomUUID();
        const record = {
          id: memberId,
          householdId: house.id,
          name: input.claim.newMemberName,
          createdAt: input.now,
          updatedAt: input.now,
        };
        house.counter += 1;
        house.tables.members[memberId] = { rev: house.counter, record };
      }

      invite.usedCount += 1;
      // A move signs the old phone out. Without a move, the only phone left on this person is an
      // expired one, which the new phone replaces.
      db.devices = db.devices.filter(
        (d) => !(d.householdId === house.id && d.memberId === memberId && (moving || isExpired(d, input.now))),
      );
      const alive = new Set(db.devices.map((d) => d.id));
      db.push = (db.push ?? []).filter((p) => alive.has(p.deviceId));
      db.devices.push({
        id: randomUUID(),
        householdId: house.id,
        memberId,
        tokenHash: input.deviceTokenHash,
        label: input.deviceLabel ?? null,
        createdAt: input.now,
        lastSeenAt: input.now,
        expiresAt: deviceExpiry(input.now),
      });
      return { result: { ok: true, householdId: house.id, memberId }, dirty: true };
    });
  }

  findDevice(tokenHash: string): Promise<DeviceInfo | null> {
    return this.run((db) => {
      const device = db.devices.find((d) => d.tokenHash === tokenHash);
      return {
        result: device
          ? {
              id: device.id,
              householdId: device.householdId,
              memberId: device.memberId,
              expiresAt: device.expiresAt ?? null,
              lastSeenAt: device.lastSeenAt ?? null,
            }
          : null,
        dirty: false,
      };
    });
  }

  listDevices(householdId: string): Promise<DeviceListItem[]> {
    return this.run((db) => ({
      result: db.devices
        .filter((d) => d.householdId === householdId)
        .map((d) => ({
          id: d.id,
          memberId: d.memberId,
          label: d.label ?? null,
          createdAt: d.createdAt,
          lastSeenAt: d.lastSeenAt ?? null,
        }))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1)),
      dirty: false,
    }));
  }

  touchDevice(deviceId: string, now: string): Promise<void> {
    return this.run((db) => {
      const device = db.devices.find((d) => d.id === deviceId);
      if (!device) {
        return { result: undefined, dirty: false };
      }
      device.lastSeenAt = now;
      device.expiresAt = deviceExpiry(now);
      return { result: undefined, dirty: true };
    });
  }

  revokeRemovedMembersDevices(householdId: string): Promise<number> {
    return this.run((db) => {
      const house = db.households[householdId];
      if (!house) {
        return { result: 0, dirty: false };
      }
      const removed = new Set(
        Object.values(house.tables.members)
          .filter((slot) => slot.record.deletedAt !== undefined)
          .map((slot) => slot.record.id),
      );
      const before = db.devices.length;
      db.devices = db.devices.filter(
        (d) => !(d.householdId === householdId && d.memberId !== null && removed.has(d.memberId)),
      );
      const alive = new Set(db.devices.map((d) => d.id));
      db.push = (db.push ?? []).filter((p) => alive.has(p.deviceId));
      const count = before - db.devices.length;
      return { result: count, dirty: count > 0 };
    });
  }

  removeDevice(deviceId: string): Promise<void> {
    return this.run((db) => {
      const before = db.devices.length;
      db.devices = db.devices.filter((d) => d.id !== deviceId);
      const pushBefore = db.push?.length ?? 0;
      db.push = (db.push ?? []).filter((p) => p.deviceId !== deviceId);
      return { result: undefined, dirty: db.devices.length !== before || db.push.length !== pushBefore };
    });
  }

  savePushSubscription(input: SavePushSubscriptionInput): Promise<void> {
    return this.run((db) => {
      if (!db.devices.some((d) => d.id === input.deviceId)) {
        return { result: undefined, dirty: false };
      }
      // Not scoped to the household on purpose: an endpoint is one browser, wherever it signs in.
      db.push = (db.push ?? []).filter((p) => p.deviceId !== input.deviceId && p.endpoint !== input.endpoint);
      db.push.push({ ...input, createdAt: input.now });
      return { result: undefined, dirty: true };
    });
  }

  removePushSubscription(deviceId: string): Promise<void> {
    return this.run((db) => {
      const before = db.push?.length ?? 0;
      db.push = (db.push ?? []).filter((p) => p.deviceId !== deviceId);
      return { result: undefined, dirty: db.push.length !== before };
    });
  }

  removePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    return this.run((db) => {
      const before = db.push?.length ?? 0;
      db.push = (db.push ?? []).filter((p) => p.endpoint !== endpoint);
      return { result: undefined, dirty: db.push.length !== before };
    });
  }

  listPushSubscriptions(householdId: string): Promise<PushSubscriptionRow[]> {
    return this.run((db) => {
      const devices = new Map(db.devices.filter((d) => d.householdId === householdId).map((d) => [d.id, d]));
      return {
        result: (db.push ?? [])
          .filter((p) => devices.has(p.deviceId))
          .map((p) => ({
            deviceId: p.deviceId,
            memberId: devices.get(p.deviceId)?.memberId ?? null,
            endpoint: p.endpoint,
            p256dh: p.p256dh,
            auth: p.auth,
            prefs: p.prefs,
          }))
          .sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1)),
        dirty: false,
      };
    });
  }

  listPushHouseholds(): Promise<string[]> {
    return this.run((db) => {
      const byDevice = new Map(db.devices.map((d) => [d.id, d.householdId]));
      const ids = new Set<string>();
      for (const p of db.push ?? []) {
        const household = byDevice.get(p.deviceId);
        if (household) {
          ids.add(household);
        }
      }
      return { result: [...ids].sort(), dirty: false };
    });
  }

  claimReminder(householdId: string, key: string, now: string): Promise<boolean> {
    return this.run((db) => {
      const reminders = (db.reminders ??= {});
      const id = `${householdId}|${key}`;
      const cutoff = new Date(Date.parse(now) - REMINDER_KEEP_MS).toISOString();
      let pruned = false;
      for (const [old, sentAt] of Object.entries(reminders)) {
        if (sentAt < cutoff) {
          delete reminders[old];
          pruned = true;
        }
      }
      if (reminders[id] !== undefined) {
        return { result: false, dirty: pruned };
      }
      reminders[id] = now;
      return { result: true, dirty: true };
    });
  }

  releaseReminder(householdId: string, key: string): Promise<void> {
    return this.run((db) => {
      const id = `${householdId}|${key}`;
      if (db.reminders?.[id] === undefined) {
        return { result: undefined, dirty: false };
      }
      delete db.reminders[id];
      return { result: undefined, dirty: true };
    });
  }

  getRecords(householdId: string, since: number): Promise<RecordsPage> {
    return this.run((db) => ({ result: pageOf(db.households[householdId], since), dirty: false }));
  }

  upsertRecords(
    householdId: string,
    records: LedgerRecords,
    _now: string,
  ): Promise<{ changed: number; cursor: number }> {
    void _now;
    return this.run((db) => {
      const house = db.households[householdId];
      if (!house) {
        return { result: { changed: 0, cursor: 0 }, dirty: false };
      }
      let changed = 0;
      for (const kind of KINDS) {
        const table = house.tables[kind] as Table<{ id: string; updatedAt: string; deletedAt?: string }>;
        for (const incoming of records[kind]) {
          const existing = table[incoming.id];
          const winner = existing ? pickNewer(existing.record, incoming) : incoming;
          if (existing && (winner === existing.record || sameRecord(winner, existing.record))) {
            continue;
          }
          house.counter += 1;
          table[incoming.id] = { rev: house.counter, record: winner };
          changed += 1;
        }
      }
      return { result: { changed, cursor: house.counter }, dirty: changed > 0 };
    });
  }
}

function liveMembers(house: HouseholdData) {
  return Object.values(house.tables.members)
    .map((slot) => slot.record)
    .filter((m) => m.deletedAt === undefined)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
}

function pageOf(house: HouseholdData | undefined, since: number): RecordsPage {
  const records = emptyRecords();
  if (!house) {
    return { records, cursor: 0 };
  }
  for (const kind of KINDS) {
    const list = records[kind] as unknown[];
    for (const slot of Object.values(house.tables[kind])) {
      if (slot.rev > since) {
        list.push(slot.record);
      }
    }
  }
  return { records, cursor: house.counter };
}
