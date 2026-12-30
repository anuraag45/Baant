import path from 'node:path';
import { FileRepo } from './fileRepo';
import { SharingUnavailableError, type LedgerRepo } from './repo';

/**
 * Picks storage: PostgreSQL through Prisma when DATABASE_URL is set, otherwise JSON files in
 * DATA_DIR (default `.data/`). The Prisma client is only loaded in the first case, so the app
 * runs without a database and without a generated client at runtime.
 *
 * Production should use PostgreSQL. The file store is refused on serverless hosts (their disks
 * are read-only or wiped between calls) unless ALLOW_FILE_STORE=1, and it logs a warning on any
 * other production server.
 */

export type StoreKind = 'file' | 'postgres';

const globalForRepo = globalThis as unknown as { __baantRepo?: Promise<LedgerRepo>; __baantWarned?: boolean };

export function storeKind(env: NodeJS.ProcessEnv = process.env): StoreKind {
  return env.DATABASE_URL?.trim() ? 'postgres' : 'file';
}

/** True on hosts where local files do not survive between requests. */
export function isServerless(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME || env.NETLIFY);
}

/** Why the file store may not run here, or null when it may. */
export function fileStoreProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.ALLOW_FILE_STORE === '1' || !isServerless(env)) {
    return null;
  }
  return 'Sharing needs a database on this server. Set DATABASE_URL.';
}

export async function createRepo(env: NodeJS.ProcessEnv = process.env): Promise<LedgerRepo> {
  if (storeKind(env) === 'postgres') {
    const [{ PrismaClient }, { PrismaRepo }] = await Promise.all([import('@prisma/client'), import('./prismaRepo')]);
    return new PrismaRepo(new PrismaClient());
  }
  const problem = fileStoreProblem(env);
  if (problem) {
    // Say so instead of losing data.
    throw new SharingUnavailableError(problem);
  }
  if (env.NODE_ENV === 'production' && !globalForRepo.__baantWarned) {
    globalForRepo.__baantWarned = true;
    console.warn(
      '[baant] WARNING: shared households are stored in JSON files because DATABASE_URL is not set. ' +
        'This is fine for one server with a persistent disk, but use PostgreSQL in production. See docs/DEPLOY.md.',
    );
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
