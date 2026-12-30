import { z } from 'zod';
import type { LedgerRecords } from '@/lib/ledger/model';
import type { Limiter } from './limiter';
import { SharingUnavailableError, type DeviceInfo, type LedgerRepo } from './repo';
import { MAX_BODY_BYTES, belongsTo, idSchema, recordsSchema } from './schema';
import { referencesKnownMembers, timestampsInRange } from './validate';
import { hashToken, inviteExpiry, looksLikeToken, newToken } from './tokens';

/** Framework-free handlers for the sharing API. Routes only adapt Request and Response around these. */

export type Failure =
  | 'bad_input'
  | 'too_large'
  | 'unauthorized'
  | 'exists'
  | 'invalid_invite'
  | 'expired'
  | 'used'
  | 'member_taken'
  | 'unknown_member'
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
};

const STATUS: Record<Failure, number> = {
  bad_input: 400,
  too_large: 413,
  unauthorized: 401,
  exists: 409,
  invalid_invite: 404,
  expired: 410,
  used: 410,
  member_taken: 409,
  unknown_member: 400,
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

// ---------- leave ----------

/** Revokes the calling device's token. The member stays in the ledger and can be claimed again with a new invite. */
export function handleLeave(authHeader: string | null, deps: Deps): Promise<Reply<{ left: true }>> {
  return guarded(async () => {
    const device = await authenticate(authHeader, deps.repo);
    if (!device) {
      return fail('unauthorized');
    }
    await deps.repo.removeDevice(device.id);
    return ok({ left: true });
  });
}

// ---------- new invite ----------

const inviteBody = z.object({ multiUse: z.boolean().optional() });

export type InviteData = { inviteToken: string; inviteUrl: string; expiresAt: string };

export function handleCreateInvite(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<InviteData>> {
  return guarded(async () => {
    const device = await authenticate(authHeader, deps.repo);
    if (!device) {
      return fail('unauthorized');
    }
    if (deviceLimited(deps, device)) {
      return fail('rate_limited');
    }
    const parsed = inviteBody.safeParse(body ?? {});
    if (!parsed.success) {
      return fail('bad_input');
    }
    const now = nowIso(deps);
    const inviteToken = newToken('invite');
    await deps.repo.createInvite({
      householdId: device.householdId,
      tokenHash: hashToken(inviteToken),
      multiUse: parsed.data.multiUse ?? true,
      now,
    });
    return ok({ inviteToken, inviteUrl: inviteUrlFor(deps, inviteToken), expiresAt: inviteExpiry(now) });
  });
}

// ---------- peek and redeem ----------

const peekBody = z.object({ token: z.string().max(100) });

export type PeekData = { householdName: string; members: { id: string; name: string; taken: boolean }[] };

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
    return ok({ householdName: peek.householdName, members: peek.members });
  });
}

const redeemBody = z.object({
  token: z.string().max(100),
  memberId: idSchema.optional(),
  newMemberName: name.optional(),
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

const syncBody = z.object({
  since: z.number().int().min(0).default(0),
  records: z.unknown().optional(),
});

export type SyncData = { records: LedgerRecords; cursor: number };

/** Push (optional) and pull in one round trip. A GET is a pull with no records. */
export function handleSync(authHeader: string | null, body: unknown, deps: Deps): Promise<Reply<SyncData>> {
  return guarded(async () => {
    const device = await authenticate(authHeader, deps.repo);
    if (!device) {
      return fail('unauthorized');
    }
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
      await deps.repo.upsertRecords(device.householdId, pushed, now);
    }
    const page = await deps.repo.getRecords(device.householdId, parsed.data.since);
    return ok({ records: page.records, cursor: page.cursor });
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
