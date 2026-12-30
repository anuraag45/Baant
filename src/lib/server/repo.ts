import type { LedgerRecords } from '@/lib/ledger/model';

/** Storage contract for shared households. Implemented by FileRepo (default) and PrismaRepo. */

export type DeviceInfo = {
  id: string;
  householdId: string;
  memberId: string | null;
  /** The token stops working after this time. Null for devices that predate expiry. */
  expiresAt: string | null;
  lastSeenAt: string | null;
};

/** One phone in the devices list. Never includes the token or its hash. */
export type DeviceListItem = {
  id: string;
  memberId: string | null;
  label: string | null;
  createdAt: string;
  lastSeenAt: string | null;
};

/** What a phone wants to hear about. Stored with its push subscription. */
export type PushPrefs = {
  /** A flatmate added an expense that involves me. */
  expenses: boolean;
  /** A flatmate recorded a payment to or from me. */
  settlements: boolean;
  /** A bill is due within 2 days. */
  bills: boolean;
  /** I have owed money for 7 or more days. */
  owed: boolean;
  /** Put rupee amounts in the notification text. Off by default. */
  amounts: boolean;
  lang: 'english' | 'hinglish';
};

/** One phone's web push subscription. A device has at most one. */
export type PushSubscriptionRow = {
  deviceId: string;
  memberId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: PushPrefs;
};

export type SavePushSubscriptionInput = {
  deviceId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: PushPrefs;
  now: string;
};

export type CreateHouseholdInput = {
  householdId: string;
  name: string;
  /** SHA-256 of the creator's device token. */
  deviceTokenHash: string;
  deviceLabel?: string;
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
  /** Makes a single-use "move to a new phone" invite that can only claim this member. */
  forMemberId?: string;
  now: string;
};

export type Claim = { memberId: string } | { newMemberName: string };

export type RedeemInput = {
  inviteTokenHash: string;
  claim: Claim;
  deviceTokenHash: string;
  deviceLabel?: string;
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
      /** Set when this invite moves one member to a new phone. */
      moveMemberId?: string;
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
  /** Phones in a household, oldest first. */
  listDevices(householdId: string): Promise<DeviceListItem[]>;
  /** Records that a device was just used and slides its expiry forward. */
  touchDevice(deviceId: string, now: string): Promise<void>;
  /** Deletes the devices of every member whose record is a tombstone. Returns how many were revoked. */
  revokeRemovedMembersDevices(householdId: string): Promise<number>;
  /** Stores or replaces this device's push subscription. A browser endpoint belongs to one device. */
  savePushSubscription(input: SavePushSubscriptionInput): Promise<void>;
  /** Forgets this device's push subscription. */
  removePushSubscription(deviceId: string): Promise<void>;
  /** Forgets a subscription the push service said is gone (404 or 410). */
  removePushSubscriptionByEndpoint(endpoint: string): Promise<void>;
  /** Subscriptions of every device in a household. */
  listPushSubscriptions(householdId: string): Promise<PushSubscriptionRow[]>;
  /** Households that have at least one push subscription, for the reminder job. */
  listPushHouseholds(): Promise<string[]>;
  /**
   * Marks a reminder as sent. Returns true for the first caller and false for every later one with
   * the same key, so a reminder goes out once per window even if the job runs twice at once.
   */
  claimReminder(householdId: string, key: string, now: string): Promise<boolean>;
  /** Undoes a claim after the send failed, so the next run tries that reminder again. */
  releaseReminder(householdId: string, key: string): Promise<void>;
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
