import type { LedgerRecords } from '@/lib/ledger/model';

/** Storage contract for shared households. Implemented by FileRepo (default) and PrismaRepo. */

export type DeviceInfo = {
  id: string;
  householdId: string;
  memberId: string | null;
};

export type CreateHouseholdInput = {
  householdId: string;
  name: string;
  /** SHA-256 of the creator's device token. */
  deviceTokenHash: string;
  /** The creator's member id inside the household, if known. */
  memberId: string | null;
  inviteTokenHash: string;
  now: string;
};

export type CreateHouseholdResult = { ok: true } | { ok: false; reason: 'exists' };

export type CreateInviteInput = {
  householdId: string;
  tokenHash: string;
  multiUse: boolean;
  now: string;
};

export type Claim = { memberId: string } | { newMemberName: string };

export type RedeemInput = {
  inviteTokenHash: string;
  claim: Claim;
  deviceTokenHash: string;
  now: string;
};

export type InviteFailure = 'invalid' | 'expired' | 'used';

export type RedeemResult =
  | { ok: true; householdId: string; memberId: string }
  | { ok: false; reason: InviteFailure | 'member_taken' | 'unknown_member' };

export type PeekResult =
  | {
      ok: true;
      householdName: string;
      members: { id: string; name: string; taken: boolean }[];
    }
  | { ok: false; reason: InviteFailure };

export type RecordsPage = {
  records: LedgerRecords;
  /** Pass this back as `since` next time to get only newer changes. */
  cursor: number;
};

export interface LedgerRepo {
  /** Registers a household, its first device and a first invite. Fails if the id is taken. */
  createHousehold(input: CreateHouseholdInput): Promise<CreateHouseholdResult>;
  createInvite(input: CreateInviteInput): Promise<void>;
  /** Looks at an invite without using it, so the join page can show who is in the household. */
  peekInvite(inviteTokenHash: string, now: string): Promise<PeekResult>;
  /** Atomically checks the invite, claims or creates a member, registers the device and counts the use. */
  redeemInvite(input: RedeemInput): Promise<RedeemResult>;
  findDevice(tokenHash: string): Promise<DeviceInfo | null>;
  /** Deletes a device so its token stops working. Frees its member to be claimed again. */
  removeDevice(deviceId: string): Promise<void>;
  /** Records changed after `since` (0 returns everything). */
  getRecords(householdId: string, since: number): Promise<RecordsPage>;
  /** Merges records with last-writer-wins and tombstones. Returns how many actually changed. */
  upsertRecords(householdId: string, records: LedgerRecords, now: string): Promise<{ changed: number; cursor: number }>;
  /** Cheap liveness check for /api/health. Throws when storage cannot be reached. */
  ping(): Promise<void>;
}

export class SharingUnavailableError extends Error {
  constructor(message = 'Sharing is not available on this server.') {
    super(message);
    this.name = 'SharingUnavailableError';
  }
}
