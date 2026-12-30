import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { LedgerRecords, Member } from '@/lib/ledger/model';
import { pickNewer } from '@/lib/ledger/merge';
import type { Limiter } from './limiter';
import { SharingUnavailableError, type DeviceInfo, type DeviceListItem, type LedgerRepo } from './repo';
import { MAX_BODY_BYTES, belongsTo, idSchema, recordsSchema } from './schema';
import { referencesKnownMembers, timestampsInRange } from './validate';
import { DEFAULT_PUSH_PREFS, isPushEndpoint, notifyPushed, runReminders, validPushKeys, type PushDeps } from './push';
import { DEVICE_TOUCH_MS, hashToken, inviteExpiry, isExpired, looksLikeToken, newToken } from './tokens';

/** Framework-free handlers for the sharing API. Routes only adapt Request and Response around these. */

export type Failure =
  | 'bad_input'
  | 'too_large'
  | 'unauthorized'
  | 'device_expired'
  | 'not_found'
  | 'exists'
  | 'invalid_invite'
  | 'expired'
  | 'used'
  | 'member_taken'
  | 'unknown_member'
  | 'forbidden'
  | 'clock_skew'
  | 'bad_reference'
  | 'rate_limited'
  | 'unavailable'
  | 'error';

export type Reply<T> = { status: number; body: { ok: true; data: T } | { ok: false; reason: Failure } };

export type Deps = {
  repo: LedgerRepo;
  now?: () => string;
  limiter?: Limiter;
  /** Limits calls that carry a valid device token, keyed by device id. */
  deviceLimiter?: Limiter;
  ip?: string;
  /** Public origin for invite links, for example https://baant.example. */
  origin?: string;
  /** Web push transport and public key. Missing when VAPID keys are not set: push is then a no-op. */
  push?: PushDeps | null;
  /**
   * Runs work after the reply has gone out (Next's `after`). Used for push notifications so a slow
   * push service never holds up a sync. Without it the work is awaited in the request.
   */
  defer?: (task: () => Promise<void>) => void;
  /** Shared secret for the reminder job. Missing means the job refuses every call. */
  cronSecret?: string | null;
};

const STATUS: Record<Failure, number> = {
  bad_input: 400,
  too_large: 413,
  unauthorized: 401,
  device_expired: 401,
  not_found: 404,
  exists: 409,
  invalid_invite: 404,
  expired: 410,
  used: 410,
  member_taken: 409,
  unknown_member: 400,
  forbidden: 403,
  clock_skew: 400,
  bad_reference: 400,
  rate_limited: 429,
  unavailable: 503,
  error: 500,
};

export function fail<T>(reason: Failure): Reply<T> {
  return { status: STATUS[reason], body: { ok: false, reason } };
}

function ok<T>(data: T): Reply<T> {
  return { status: 200, body: { ok: true, data } };
}

function nowIso(deps: Deps): string {
  return deps.now ? deps.now() : new Date().toISOString();
}

function tooBig(error: z.ZodError): boolean {
  return error.issues.some((i) => i.code === 'too_big');
}

/** Runs a handler body, turning storage problems into friendly failures without logging details. */
async function guarded<T>(work: () => Promise<Reply<T>>): Promise<Reply<T>> {
  try {
    return await work();
  } catch (error) {
    return fail(error instanceof SharingUnavailableError ? 'unavailable' : 'error');
  }
}

function limited(deps: Deps): boolean {
  return Boolean(deps.limiter) && !deps.limiter!.hit(deps.ip ?? 'local');
}

function deviceLimited(deps: Deps, device: DeviceInfo): boolean {
  return Boolean(deps.deviceLimiter) && !deps.deviceLimiter!.hit(device.id);
}

const name = z.string().trim().min(1).max(60);

// ---------- create household ----------

const createBody = z.object({
  householdId: idSchema,
  name: z.string().trim().min(1).max(80),
  memberId: idSchema.optional(),
  deviceLabel: z.string().trim().max(40).optional(),
});

export type CreateData = {
  householdId: string;
  deviceToken: string;
  inviteToken: string;
  inviteUrl: string;
  inviteExpiresAt: string;
};

export function inviteUrlFor(deps: Deps, token: string): string {
  return `${(deps.origin ?? '').replace(/\/$/, '')}/join/${token}`;
}

export function handleCreateHousehold(body: unknown, deps: Deps): Promise<Reply<CreateData>> {
  return guarded(async () => {
    if (limited(deps)) {
      return fail('rate_limited');
    }
    const parsed = createBody.safeParse(body);
    if (!parsed.success) {
      return fail('bad_input');
    }
    const now = nowIso(deps);
    const deviceToken = newToken('device');
    const inviteToken = newToken('invite');
    const created = await deps.repo.createHousehold({
      householdId: parsed.data.householdId,
      name: parsed.data.name,
      deviceTokenHash: hashToken(deviceToken),
      memberId: parsed.data.memberId ?? null,
      ...(parsed.data.deviceLabel ? { deviceLabel: parsed.data.deviceLabel } : {}),
      inviteTokenHash: hashToken(inviteToken),
      now,
    });
    if (!created.ok) {
      return fail('exists');
    }
    return ok({
      householdId: parsed.data.householdId,
      deviceToken,
      inviteToken,
      inviteUrl: inviteUrlFor(deps, inviteToken),
      inviteExpiresAt: inviteExpiry(now),
    });
  });
}

// ---------- device auth ----------

export async function authenticate(header: string | null, repo: LedgerRepo): Promise<DeviceInfo | null> {
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!looksLikeToken(token, 'device')) {
    return null;
  }
  return repo.findDevice(hashToken(token));
}

type Authorized = { ok: true; device: DeviceInfo } | { ok: false; reason: 'unauthorized' | 'device_expired' };

/**
 * Finds the calling device and checks it has not expired. A device that is used keeps its token
 * alive: the expiry slides forward, written at most once an hour.
 */
export async function authorize(header: string | null, deps: Deps): Promise<Authorized> {
  const device = await authenticate(header, deps.repo);
  if (!device) {
    return { ok: false, reason: 'unauthorized' };
  }
  const now = nowIso(deps);
  if (isExpired(device, now)) {
    // The row stays so the phone keeps getting this answer. Invites ignore expired phones, so the
    // owner can sign in again with a normal invite.
    return { ok: false, reason: 'device_expired' };
  }
  if (device.lastSeenAt === null || Date.parse(now) - Date.parse(device.lastSeenAt) >= DEVICE_TOUCH_MS) {
    await deps.repo.touchDevice(device.id, now);
  }
  return { ok: true, device };
}

// ---------- leave ----------

/** Revokes the calling device's token. The member stays in the ledger and can be claimed again with a new invite. */
export function handleLeave(authHeader: string | null, deps: Deps): Promise<Reply<{ left: true }>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    const device = auth.device;
    await deps.repo.removeDevice(device.id);
    return ok({ left: true });
  });
}

// ---------- new invite ----------

const inviteBody = z.object({ multiUse: z.boolean().optional(), moveMemberId: idSchema.optional() });

export type InviteData = { inviteToken: string; inviteUrl: string; expiresAt: string };

export function handleCreateInvite(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<InviteData>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    const device = auth.device;
    if (deviceLimited(deps, device)) {
      return fail('rate_limited');
    }
    const parsed = inviteBody.safeParse(body ?? {});
    if (!parsed.success) {
      return fail('bad_input');
    }
    const now = nowIso(deps);
    const move = parsed.data.moveMemberId;
    if (move !== undefined) {
      // Trust model: a phone may move only its own person. To get someone else back in, sign their
      // phone out in the devices list and let them join with a normal invite.
      if (move !== device.memberId) {
        return fail('forbidden');
      }
      const { records } = await deps.repo.getRecords(device.householdId, 0);
      if (!records.members.some((m) => m.id === move && m.deletedAt === undefined)) {
        return fail('unknown_member');
      }
    }
    const inviteToken = newToken('invite');
    await deps.repo.createInvite({
      householdId: device.householdId,
      tokenHash: hashToken(inviteToken),
      // A move invite is for one phone, once.
      multiUse: move !== undefined ? false : (parsed.data.multiUse ?? true),
      ...(move !== undefined ? { forMemberId: move } : {}),
      now,
    });
    return ok({ inviteToken, inviteUrl: inviteUrlFor(deps, inviteToken), expiresAt: inviteExpiry(now) });
  });
}

// ---------- peek and redeem ----------

const peekBody = z.object({ token: z.string().max(100) });

export type PeekData = {
  householdName: string;
  members: { id: string; name: string; taken: boolean }[];
  /** Set when this link moves one person to a new phone. */
  moveMemberId?: string;
};

export function handlePeekInvite(body: unknown, deps: Deps): Promise<Reply<PeekData>> {
  return guarded(async () => {
    if (limited(deps)) {
      return fail('rate_limited');
    }
    const parsed = peekBody.safeParse(body);
    if (!parsed.success || !looksLikeToken(parsed.data.token, 'invite')) {
      return fail('invalid_invite');
    }
    const peek = await deps.repo.peekInvite(hashToken(parsed.data.token), nowIso(deps));
    if (!peek.ok) {
      return fail(peek.reason === 'invalid' ? 'invalid_invite' : peek.reason);
    }
    return ok({
      householdName: peek.householdName,
      members: peek.members,
      ...(peek.moveMemberId ? { moveMemberId: peek.moveMemberId } : {}),
    });
  });
}

const redeemBody = z.object({
  token: z.string().max(100),
  memberId: idSchema.optional(),
  newMemberName: name.optional(),
  deviceLabel: z.string().trim().max(40).optional(),
});

export type RedeemData = {
  householdId: string;
  memberId: string;
  deviceToken: string;
  records: LedgerRecords;
  cursor: number;
};

export function handleRedeem(body: unknown, deps: Deps): Promise<Reply<RedeemData>> {
  return guarded(async () => {
    if (limited(deps)) {
      return fail('rate_limited');
    }
    const parsed = redeemBody.safeParse(body);
    if (!parsed.success || (parsed.data.memberId === undefined) === (parsed.data.newMemberName === undefined)) {
      return fail('bad_input');
    }
    if (!looksLikeToken(parsed.data.token, 'invite')) {
      return fail('invalid_invite');
    }
    const deviceToken = newToken('device');
    const result = await deps.repo.redeemInvite({
      inviteTokenHash: hashToken(parsed.data.token),
      claim:
        parsed.data.memberId !== undefined
          ? { memberId: parsed.data.memberId }
          : { newMemberName: parsed.data.newMemberName! },
      deviceTokenHash: hashToken(deviceToken),
      ...(parsed.data.deviceLabel ? { deviceLabel: parsed.data.deviceLabel } : {}),
      now: nowIso(deps),
    });
    if (!result.ok) {
      return fail(result.reason === 'invalid' ? 'invalid_invite' : result.reason);
    }
    const page = await deps.repo.getRecords(result.householdId, 0);
    return ok({
      householdId: result.householdId,
      memberId: result.memberId,
      deviceToken,
      records: page.records,
      cursor: page.cursor,
    });
  });
}

// ---------- sync ----------

/**
 * The cheap member-removal rules the server can hold without a stale view of the ledger:
 * a phone cannot remove its own person (that is what Stop sharing is for), and a household
 * keeps at least one person. Whether the person is settled up is only checked on the phone,
 * because a server check against a lagging phone would block that phone's sync for good.
 */
function removalAllowed(device: DeviceInfo, current: Member[], pushed: Member[]): boolean {
  if (!pushed.some((m) => m.deletedAt !== undefined)) {
    return true;
  }
  if (pushed.some((m) => m.id === device.memberId && m.deletedAt !== undefined)) {
    return false;
  }
  const merged = new Map(current.map((m) => [m.id, m]));
  for (const m of pushed) {
    const existing = merged.get(m.id);
    merged.set(m.id, existing ? pickNewer(existing, m) : m);
  }
  const live = (list: Iterable<Member>) => [...list].filter((m) => m.deletedAt === undefined).length;
  return live(current) === 0 || live(merged.values()) > 0;
}

const syncBody = z.object({
  since: z.number().int().min(0).default(0),
  records: z.unknown().optional(),
});

export type SyncData = { records: LedgerRecords; cursor: number };

/** Push (optional) and pull in one round trip. A GET is a pull with no records. */
export function handleSync(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<SyncData>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    const device = auth.device;
    if (deviceLimited(deps, device)) {
      return fail('rate_limited');
    }
    const parsed = syncBody.safeParse(body ?? {});
    if (!parsed.success) {
      return fail('bad_input');
    }
    let pushed: LedgerRecords | null = null;
    if (parsed.data.records !== undefined) {
      const records = recordsSchema.safeParse(parsed.data.records);
      if (!records.success) {
        return fail(tooBig(records.error) ? 'too_large' : 'bad_input');
      }
      if (!belongsTo(device.householdId, records.data)) {
        return fail('unauthorized');
      }
      pushed = records.data;
    }
    if (pushed) {
      const now = nowIso(deps);
      if (!timestampsInRange(now, pushed)) {
        return fail('clock_skew');
      }
      const current = await deps.repo.getRecords(device.householdId, 0);
      if (!referencesKnownMembers(current.records.members.map((m) => m.id), pushed)) {
        return fail('bad_reference');
      }
      if (!removalAllowed(device, current.records.members, pushed.members)) {
        return fail('forbidden');
      }
      await deps.repo.upsertRecords(device.householdId, pushed, now);
      if (deps.push) {
        const { transport } = deps.push;
        const notify = async () => {
          try {
            await notifyPushed({
              repo: deps.repo,
              transport,
              householdId: device.householdId,
              actor: { deviceId: device.id, memberId: device.memberId },
              before: current.records,
              pushed,
            });
          } catch {
            // A failed notification must never fail the sync that triggered it.
          }
        };
        if (deps.defer) {
          deps.defer(notify);
        } else {
          await notify();
        }
      }
      if (pushed.members.some((m) => m.deletedAt !== undefined)) {
        // A removed person's phones stop working. Only members whose current record is removed count.
        await deps.repo.revokeRemovedMembersDevices(device.householdId);
      }
    }
    const page = await deps.repo.getRecords(device.householdId, parsed.data.since);
    return ok({ records: page.records, cursor: page.cursor });
  });
}

// ---------- devices ----------

export type DeviceView = DeviceListItem & { isYou: boolean };

/** Every phone in the household, so a person can see who is signed in and sign one out. */
export function handleListDevices(authHeader: string | null, deps: Deps): Promise<Reply<{ devices: DeviceView[] }>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    if (deviceLimited(deps, auth.device)) {
      return fail('rate_limited');
    }
    const devices = await deps.repo.listDevices(auth.device.householdId);
    return ok({ devices: devices.map((d) => ({ ...d, isYou: d.id === auth.device.id })) });
  });
}

const removeDeviceBody = z.object({ deviceId: z.string().min(1).max(100) });

/** Signs out one other phone in the same household. That phone's member and records are untouched. */
export function handleRemoveDevice(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<{ removed: true }>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    if (deviceLimited(deps, auth.device)) {
      return fail('rate_limited');
    }
    const parsed = removeDeviceBody.safeParse(body ?? {});
    // Signing out this phone is what "stop sharing" is for.
    if (!parsed.success || parsed.data.deviceId === auth.device.id) {
      return fail('bad_input');
    }
    const devices = await deps.repo.listDevices(auth.device.householdId);
    if (!devices.some((d) => d.id === parsed.data.deviceId)) {
      return fail('not_found');
    }
    await deps.repo.removeDevice(parsed.data.deviceId);
    return ok({ removed: true });
  });
}

// ---------- web push ----------

export type PushConfigData = { enabled: boolean; publicKey: string | null };

/** Tells the browser whether this server can send push, and the public key it needs to subscribe. */
export function handlePushConfig(deps: Deps): Reply<PushConfigData> {
  return ok({ enabled: Boolean(deps.push), publicKey: deps.push?.publicKey ?? null });
}

const prefsBody = z.object({
  expenses: z.boolean().default(DEFAULT_PUSH_PREFS.expenses),
  settlements: z.boolean().default(DEFAULT_PUSH_PREFS.settlements),
  bills: z.boolean().default(DEFAULT_PUSH_PREFS.bills),
  owed: z.boolean().default(DEFAULT_PUSH_PREFS.owed),
  amounts: z.boolean().default(DEFAULT_PUSH_PREFS.amounts),
  lang: z.enum(['english', 'hinglish']).default(DEFAULT_PUSH_PREFS.lang),
});

const subscribeBody = z.object({
  subscription: z.object({
    endpoint: z.string().max(1000),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  }),
  prefs: prefsBody.default(DEFAULT_PUSH_PREFS),
});

/** Saves this phone's push subscription (or updates its preferences). */
export function handlePushSubscribe(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<{ subscribed: true }>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    if (deviceLimited(deps, auth.device)) {
      return fail('rate_limited');
    }
    if (!deps.push) {
      return fail('unavailable');
    }
    const parsed = subscribeBody.safeParse(body ?? {});
    if (
      !parsed.success ||
      !isPushEndpoint(parsed.data.subscription.endpoint) ||
      !validPushKeys(parsed.data.subscription.keys.p256dh, parsed.data.subscription.keys.auth)
    ) {
      return fail('bad_input');
    }
    const { subscription, prefs } = parsed.data;
    await deps.repo.savePushSubscription({
      deviceId: auth.device.id,
      endpoint: subscription.endpoint,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
      prefs,
      now: nowIso(deps),
    });
    return ok({ subscribed: true });
  });
}

/** Stops notifications for this phone. Works even when push is not configured. */
export function handlePushUnsubscribe(authHeader: string | null, deps: Deps): Promise<Reply<{ unsubscribed: true }>> {
  return guarded(async () => {
    const auth = await authorize(authHeader, deps);
    if (!auth.ok) {
      return fail(auth.reason);
    }
    await deps.repo.removePushSubscription(auth.device.id);
    return ok({ unsubscribed: true });
  });
}

function sameSecret(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export type ReminderData = { households: number; sent: number; pruned: number; skipped: number; failed: number };

/**
 * The reminder job (Vercel Cron sends `Authorization: Bearer $CRON_SECRET`). Refuses every call
 * when CRON_SECRET is not set, so it can never be run by strangers by accident.
 */
export function handleCronReminders(authHeader: string | null, deps: Deps): Promise<Reply<ReminderData>> {
  return guarded(async () => {
    const secret = deps.cronSecret;
    const given = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!secret || !given || !sameSecret(given, secret)) {
      return fail('unauthorized');
    }
    if (!deps.push) {
      return ok({ households: 0, sent: 0, pruned: 0, skipped: 0, failed: 0 });
    }
    return ok(await runReminders(deps.repo, deps.push.transport, nowIso(deps)));
  });
}

// ---------- request helpers ----------

/** Reads a JSON body of at most MAX_BODY_BYTES. Returns undefined when too large and null when unreadable. */
export async function readLimitedJson(request: Request): Promise<unknown | null | undefined> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) {
    return undefined;
  }
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return undefined;
    }
    return text ? JSON.parse(text) : {};
  } catch {
    return null;
  }
}
