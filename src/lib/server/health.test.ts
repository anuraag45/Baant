import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileRepo } from './fileRepo';
import { checkHealth } from './health';
import { createRepo, fileStoreProblem, storeKind } from './index';
import { SharingUnavailableError, type LedgerRepo } from './repo';

const dirs: string[] = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baant-health-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;

describe('store selection and production guard', () => {
  it('uses postgres only when DATABASE_URL is set', () => {
    expect(storeKind(env({ DATABASE_URL: 'postgresql://x' }))).toBe('postgres');
    expect(storeKind(env({ DATABASE_URL: '  ' }))).toBe('file');
    expect(storeKind(env({}))).toBe('file');
  });

  it('refuses the file store on serverless hosts unless ALLOW_FILE_STORE=1', async () => {
    for (const host of ['VERCEL', 'AWS_LAMBDA_FUNCTION_NAME', 'NETLIFY']) {
      expect(fileStoreProblem(env({ [host]: '1' }))).toMatch(/DATABASE_URL/);
      await expect(createRepo(env({ [host]: '1' }))).rejects.toBeInstanceOf(SharingUnavailableError);
    }
    expect(fileStoreProblem(env({ VERCEL: '1', ALLOW_FILE_STORE: '1' }))).toBeNull();
    expect(fileStoreProblem(env({ VERCEL: '1', ALLOW_FILE_STORE: 'true' }))).not.toBeNull();
  });

  it('warns once but keeps working on a production server with a disk', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const repo = await createRepo(env({ NODE_ENV: 'production', DATA_DIR: tempDir() }));
    expect(repo).toBeInstanceOf(FileRepo);
    await createRepo(env({ NODE_ENV: 'production', DATA_DIR: tempDir() }));
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('does not warn in development', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await createRepo(env({ NODE_ENV: 'development', DATA_DIR: tempDir() }));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('checkHealth', () => {
  it('reports a working file store', async () => {
    const dir = tempDir();
    const health = await checkHealth(env({ DATA_DIR: dir }), async () => new FileRepo(dir));
    expect(health).toEqual({ ok: true, store: 'file', storage: 'up' });
  });

  it('reports a database that does not answer, without leaking the error', async () => {
    const repo = { ping: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=secret')) };
    const health = await checkHealth(env({ DATABASE_URL: 'postgresql://u:secret@10.0.0.5/db' }), async () => repo as unknown as LedgerRepo);
    expect(health).toEqual({ ok: false, store: 'postgres', storage: 'down' });
    expect(JSON.stringify(health)).not.toMatch(/secret|10\.0\.0\.5/);
  });

  it('reports storage that cannot run here', async () => {
    const health = await checkHealth(env({ VERCEL: '1' }), () => createRepo(env({ VERCEL: '1' })));
    expect(health).toEqual({ ok: false, store: 'file', storage: 'unavailable' });
  });
});
