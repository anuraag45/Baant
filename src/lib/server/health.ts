import { storeKind, type StoreKind } from './index';
import type { LedgerRepo } from './repo';

/**
 * Body of GET /api/health. Never includes URLs, hosts or error messages, only fixed codes.
 * - storage "up": the store answered a ping
 * - storage "down": the store was created but the ping failed (database unreachable, disk not writable)
 * - storage "unavailable": the store cannot run here at all (for example the file store on serverless)
 */
export type Health = {
  ok: boolean;
  store: StoreKind;
  storage: 'up' | 'down' | 'unavailable';
};

export async function checkHealth(env: NodeJS.ProcessEnv, getRepo: () => Promise<LedgerRepo>): Promise<Health> {
  const store = storeKind(env);
  let repo: LedgerRepo;
  try {
    repo = await getRepo();
  } catch {
    return { ok: false, store, storage: 'unavailable' };
  }
  try {
    await repo.ping();
    return { ok: true, store, storage: 'up' };
  } catch {
    return { ok: false, store, storage: 'down' };
  }
}
