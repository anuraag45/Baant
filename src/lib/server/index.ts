import path from 'node:path';
import { FileRepo } from './fileRepo';
import { SharingUnavailableError, type LedgerRepo } from './repo';

/**
 * Picks storage: PostgreSQL through Prisma when DATABASE_URL is set, otherwise JSON files in
 * DATA_DIR (default `.data/`). The Prisma client is only loaded in the first case, so the app
 * runs without a database and without a generated client at runtime.
 */

const globalForRepo = globalThis as unknown as { __baantRepo?: Promise<LedgerRepo> };

export async function createRepo(env: NodeJS.ProcessEnv = process.env): Promise<LedgerRepo> {
  if (env.DATABASE_URL?.trim()) {
    const [{ PrismaClient }, { PrismaRepo }] = await Promise.all([import('@prisma/client'), import('./prismaRepo')]);
    return new PrismaRepo(new PrismaClient());
  }
  if (env.VERCEL) {
    // Serverless disks are read-only or thrown away between calls. Say so instead of losing data.
    throw new SharingUnavailableError('Sharing needs a database on this server. Set DATABASE_URL.');
  }
  return new FileRepo(env.DATA_DIR?.trim() || path.join(process.cwd(), '.data'));
}

/** One repo per server process (survives hot reloads in dev). */
export function getRepo(): Promise<LedgerRepo> {
  globalForRepo.__baantRepo ??= createRepo().catch((error) => {
    globalForRepo.__baantRepo = undefined;
    throw error;
  });
  return globalForRepo.__baantRepo;
}
