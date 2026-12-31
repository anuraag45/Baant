import { addConflicts } from './conflicts';
import { getState, updateState, waitForUndo } from './store';
import { createSyncEngine, getSyncConfig, setSyncConfig, type SyncEngine } from './sync';

/** The sync engine wired to this browser's store and localStorage. */
let engine: SyncEngine | undefined;

/** A coarse, human name for this phone. No exact user agent is sent. */
export function deviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return 'iPhone';
  }
  if (/Android/i.test(ua)) {
    return 'Android phone';
  }
  return 'Computer';
}

export function browserEngine(): SyncEngine {
  engine ??= createSyncEngine({
    fetchFn: (input, init) => fetch(input, init),
    now: () => new Date().toISOString(),
    getState,
    updateState,
    beforeSync: waitForUndo,
    getConfig: getSyncConfig,
    setConfig: setSyncConfig,
    deviceLabel: deviceLabel(),
    onConflicts: addConflicts,
  });
  return engine;
}
