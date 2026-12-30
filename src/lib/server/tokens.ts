import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Invite and device tokens: 128 random bits, shown once, stored only as SHA-256 hashes. */

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** A device token works for 90 days after it was last used. */
export const DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** Re-stamp lastSeenAt (and slide the expiry) at most this often, to avoid a write on every poll. */
export const DEVICE_TOUCH_MS = 60 * 60 * 1000;

export type TokenKind = 'invite' | 'device';

const PREFIX: Record<TokenKind, string> = { invite: 'bi', device: 'bd' };

export function newToken(kind: TokenKind): string {
  return `${PREFIX[kind]}_${randomBytes(16).toString('base64url')}`;
}

/** True for strings shaped like a token we could have issued (cheap check before hashing). */
export function looksLikeToken(value: unknown, kind: TokenKind): value is string {
  return typeof value === 'string' && new RegExp(`^${PREFIX[kind]}_[A-Za-z0-9_-]{22}$`).test(value);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Compares a presented token against a stored hash without leaking timing. */
export function verifyToken(token: string, storedHash: string): boolean {
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type InviteState = {
  expiresAt: string;
  multiUse: boolean;
  usedCount: number;
};

export type InviteCheck = { ok: true } | { ok: false; reason: 'expired' | 'used' };

/** An invite works until it expires, and a single-use invite works exactly once. */
export function checkInvite(invite: InviteState, nowIso: string): InviteCheck {
  if (invite.expiresAt <= nowIso) {
    return { ok: false, reason: 'expired' };
  }
  if (!invite.multiUse && invite.usedCount > 0) {
    return { ok: false, reason: 'used' };
  }
  return { ok: true };
}

/** True once a device token has passed its expiry. Devices that predate expiry (null) never expire. */
export function isExpired(device: { expiresAt: string | null | undefined }, nowIso: string): boolean {
  return device.expiresAt != null && device.expiresAt <= nowIso;
}

export function deviceExpiry(nowIso: string): string {
  return new Date(new Date(nowIso).getTime() + DEVICE_TTL_MS).toISOString();
}

export function inviteExpiry(nowIso: string): string {
  return new Date(new Date(nowIso).getTime() + INVITE_TTL_MS).toISOString();
}
