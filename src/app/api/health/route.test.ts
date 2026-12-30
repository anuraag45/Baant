import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-health-route-'));
  vi.resetModules();
  (globalThis as { __baantRepo?: unknown }).__baantRepo = undefined;
  vi.stubEnv('DATABASE_URL', '');
  vi.stubEnv('VERCEL', '');
  vi.stubEnv('AWS_LAMBDA_FUNCTION_NAME', '');
  vi.stubEnv('NETLIFY', '');
  vi.stubEnv('DATA_DIR', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  (globalThis as { __baantRepo?: unknown }).__baantRepo = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('GET /api/health', () => {
  it('returns 200 with the store kind when storage works', async () => {
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, store: 'file', storage: 'up' });
  });

  it('returns 503 on a serverless host without a database', async () => {
    vi.stubEnv('VERCEL', '1');
    const { GET } = await import('./route');
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, store: 'file', storage: 'unavailable' });
  });
});
