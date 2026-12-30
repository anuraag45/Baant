import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGuard, hashKey } from './guard';

const base = { perMinute: 10, perDay: 200, cacheSize: 3 };

describe('hashKey', () => {
  it('is stable and sensitive to every part', () => {
    expect(hashKey('parse', 'a', 'b')).toBe(hashKey('parse', 'a', 'b'));
    expect(hashKey('parse', 'a', 'b')).not.toBe(hashKey('parse', 'ab', ''));
    expect(hashKey('parse', 'a')).not.toBe(hashKey('receipt', 'a'));
    expect(hashKey('parse', 'a')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('cache', () => {
  it('returns what was stored and evicts the least recently used', () => {
    const guard = createGuard(base);
    guard.cacheSet('a', 1);
    guard.cacheSet('b', 2);
    guard.cacheSet('c', 3);
    expect(guard.cacheGet('a')).toBe(1); // a is now most recent
    guard.cacheSet('d', 4); // evicts b
    expect(guard.cacheGet('b')).toBeUndefined();
    expect(guard.cacheGet('a')).toBe(1);
    expect(guard.cacheGet('d')).toBe(4);
  });

  it('survives a restart through the cache file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-cache-'));
    const cacheFile = path.join(dir, 'nested', 'ai-cache.json');
    createGuard({ ...base, cacheFile }).cacheSet('k', { text: 'hi' });
    expect(createGuard({ ...base, cacheFile }).cacheGet('k')).toEqual({ text: 'hi' });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('starts empty when the cache file is corrupt', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-cache-'));
    const cacheFile = path.join(dir, 'ai-cache.json');
    fs.writeFileSync(cacheFile, '{broken');
    expect(createGuard({ ...base, cacheFile }).cacheGet('k')).toBeUndefined();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('rate limiter', () => {
  it('blocks the 11th request in a minute and frees up later', () => {
    let t = Date.UTC(2025, 5, 15, 10, 0, 0);
    const guard = createGuard({ ...base, now: () => t });
    for (let i = 0; i < 10; i++) {
      expect(guard.allow('1.1.1.1').ok).toBe(true);
    }
    expect(guard.allow('1.1.1.1')).toEqual({ ok: false, scope: 'minute' });
    expect(guard.allow('2.2.2.2').ok).toBe(true); // other IPs are unaffected
    t += 61_000;
    expect(guard.allow('1.1.1.1').ok).toBe(true);
  });

  it('enforces the daily cap across IPs and resets the next day', () => {
    let t = Date.UTC(2025, 5, 15, 10, 0, 0);
    const guard = createGuard({ ...base, perDay: 3, now: () => t });
    expect(guard.allow('a').ok).toBe(true);
    expect(guard.allow('b').ok).toBe(true);
    expect(guard.allow('c').ok).toBe(true);
    expect(guard.allow('d')).toEqual({ ok: false, scope: 'day' });
    t += 24 * 3600 * 1000;
    expect(guard.allow('d').ok).toBe(true);
  });
});
