import { describe, expect, it } from 'vitest';
import {
  INVITE_TTL_MS,
  checkInvite,
  hashToken,
  inviteExpiry,
  looksLikeToken,
  newToken,
  verifyToken,
} from './tokens';

describe('tokens', () => {
  it('issues 128-bit tokens that are unique and well shaped', () => {
    const a = newToken('invite');
    const b = newToken('invite');
    expect(a).not.toBe(b);
    expect(looksLikeToken(a, 'invite')).toBe(true);
    expect(looksLikeToken(a, 'device')).toBe(false);
    expect(looksLikeToken(newToken('device'), 'device')).toBe(true);
    expect(Buffer.from(a.slice(3), 'base64url')).toHaveLength(16);
  });

  it('rejects malformed values', () => {
    expect(looksLikeToken(undefined, 'device')).toBe(false);
    expect(looksLikeToken('bd_short', 'device')).toBe(false);
    expect(looksLikeToken('', 'invite')).toBe(false);
  });

  it('verifies against the stored hash only', () => {
    const token = newToken('device');
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(verifyToken(token, hash)).toBe(true);
    expect(verifyToken(newToken('device'), hash)).toBe(false);
    expect(verifyToken(token, 'not-hex')).toBe(false);
  });

  it('expires invites after 7 days', () => {
    const now = '2025-06-01T10:00:00.000Z';
    const expiresAt = inviteExpiry(now);
    expect(new Date(expiresAt).getTime() - new Date(now).getTime()).toBe(INVITE_TTL_MS);
    const invite = { expiresAt, multiUse: true, usedCount: 3 };
    expect(checkInvite(invite, '2025-06-08T09:59:59.999Z')).toEqual({ ok: true });
    expect(checkInvite(invite, expiresAt)).toEqual({ ok: false, reason: 'expired' });
  });

  it('lets a single-use invite work once', () => {
    const expiresAt = '2030-01-01T00:00:00.000Z';
    const now = '2025-06-01T10:00:00.000Z';
    expect(checkInvite({ expiresAt, multiUse: false, usedCount: 0 }, now)).toEqual({ ok: true });
    expect(checkInvite({ expiresAt, multiUse: false, usedCount: 1 }, now)).toEqual({ ok: false, reason: 'used' });
    expect(checkInvite({ expiresAt, multiUse: true, usedCount: 5 }, now)).toEqual({ ok: true });
  });
});
