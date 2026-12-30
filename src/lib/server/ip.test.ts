import { describe, expect, it } from 'vitest';
import { clientIpFrom } from './ip';

const req = (xff?: string) => new Request('http://x.test/', { headers: xff ? { 'x-forwarded-for': xff } : {} });

describe('clientIpFrom', () => {
  it('ignores forwarding headers unless TRUST_PROXY is set', () => {
    expect(clientIpFrom(req('6.6.6.6'), undefined)).toBe('local');
    expect(clientIpFrom(req('6.6.6.6'), '')).toBe('local');
    expect(clientIpFrom(req('6.6.6.6'), '0')).toBe('local');
    expect(clientIpFrom(req('6.6.6.6'), 'yes')).toBe('local');
  });

  it('uses the entry added by the trusted proxy, not the one the client wrote', () => {
    expect(clientIpFrom(req('6.6.6.6, 203.0.113.9'), '1')).toBe('203.0.113.9');
    expect(clientIpFrom(req('6.6.6.6, 203.0.113.9, 10.0.0.1'), '2')).toBe('203.0.113.9');
  });

  it('cannot be rotated by a spoofed first entry', () => {
    const a = clientIpFrom(req('1.1.1.1, 203.0.113.9'), '1');
    const b = clientIpFrom(req('2.2.2.2, 203.0.113.9'), '1');
    expect(a).toBe(b);
  });

  it('falls back when the header is missing or has too few entries', () => {
    expect(clientIpFrom(req(), '1')).toBe('local');
    expect(clientIpFrom(req('203.0.113.9'), '2')).toBe('local');
  });
});
