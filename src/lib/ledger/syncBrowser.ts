import { getState, updateState } from './store';
import { createSyncEngine, getSyncConfig, setSyncConfig, type SyncEngine } from './sync';

/** The sync engine wired to this browser's store and localStorage. */
let engine: SyncEngine | undefined;

export function browserEngine(): SyncEngine {
  engine ??= createSyncEngine({
    fetchFn: (input, init) => fetch(input, init),
    now: () => new Date().toISOString(),
    getState,
    updateState,
    getConfig: getSyncConfig,
    setConfig: setSyncConfig,
  });
  return engine;
}
