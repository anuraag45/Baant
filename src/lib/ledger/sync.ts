import type {
  CreateData,
  DeviceView,
  Failure,
  InviteData,
  PeekData,
  RedeemData,
  Reply,
  SyncData,
} from '@/lib/server/handlers';
import { formatMoney } from '../core/money';
import { sameRecord } from './canonical';
import { mergeIntoState, pickNewer, sharedRecords } from './merge';
import { RECORD_KEYS, type LedgerRecords, type LedgerState } from './model';

/**
 * Optional sync with a Baant server. The app never needs it: everything is stored on the phone
 * first. Sharing adds a device token and a cursor, kept in their own localStorage key (not in the
 * ledger, so backups never contain the token).
 *
 * Offline queue: a record is "waiting" when its updatedAt is newer than `pushedUpTo`. Nothing
 * extra is stored, so the queue survives restarts and merges by itself.
 */

export const SYNC_KEY = 'baant:sync';
const CHUNK = 400;

export type SyncConfig = {
  householdId: string;
  deviceToken: string;
  /** This device's member id in the shared household. */
  memberId: string;
  /** Highest server revision already applied here. */
  cursor: number;
  /** Local changes up to this time are on the server. */
  pushedUpTo: string;
  lastSyncedAt?: string;
  /** The server refused the current changes. Resume only after a manual retry. */
  syncBlocked?: boolean;
  /**
   * Versions the server already has whose updatedAt is later than pushedUpTo (a phone clock that
   * runs behind the server's or a flatmate's). Without this they would look unsent forever.
   */
  known?: Record<string, string>;
};

export type ApiFailure = Failure | 'offline';
export type ApiResult<T> = { ok: true; data: T } | { ok: false; reason: ApiFailure };

export type SyncOutcome =
  | { ok: true; pushed: number; pulled: number }
  | { ok: false; reason: ApiFailure | 'not_shared' };

export type SyncDeps = {
  fetchFn: typeof fetch;
  now: () => string;
  getState: () => LedgerState;
  updateState: (change: (state: LedgerState) => LedgerState) => void;
  getConfig: () => SyncConfig | null;
  setConfig: (config: SyncConfig | null) => void;
  beforeSync?: () => Promise<void>;
  /** Base URL of the server, empty for the same origin. */
  baseUrl?: string;
  /** Short name for this phone in the devices list, such as "Android phone". */
  deviceLabel?: string;
  /** Called when a remote version replaced a change that was still waiting on this phone. */
  onConflicts?: (notes: ConflictNote[]) => void;
};

export type ConflictNote = {
  id: string;
  kind: 'expense' | 'payment' | 'bill';
  /** Short text for the record, such as "Dinner, ₹450". */
  label: string;
  /** True when the other phone deleted it. */
  deleted: boolean;
  at: string;
};

/** True when the server no longer accepts this phone (signed out, moved, removed or expired). */
export function isSignedOut(reason: ApiFailure | 'not_shared'): boolean {
  return reason === 'unauthorized' || reason === 'device_expired';
}

// ---------- pure helpers ----------

function emptyRecords(): LedgerRecords {
  return { households: [], members: [], expenses: [], settlements: [], recurring: [] };
}

function countOf(records: LedgerRecords): number {
  return RECORD_KEYS.reduce((sum, key) => sum + records[key].length, 0);
}

/** Only the shared household is ever sent. Private friend IOU households stay on the phone. */
export function sharedHouseholdRecords(state: LedgerState, householdId: string): LedgerRecords {
  const all = sharedRecords(state);
  return {
    households: all.households.filter((h) => h.id === householdId),
    members: all.members.filter((m) => m.householdId === householdId),
    expenses: all.expenses.filter((e) => e.householdId === householdId),
    settlements: all.settlements.filter((s) => s.householdId === householdId),
    recurring: all.recurring.filter((r) => r.householdId === householdId),
  };
}

/** Records changed on this phone since the last successful push. */
export function pendingRecords(state: LedgerState, config: SyncConfig): LedgerRecords {
  const all = sharedHouseholdRecords(state, config.householdId);
  const known = config.known ?? {};
  const newer = <T extends { id: string; updatedAt: string }>(list: T[]) =>
    list.filter((r) => r.updatedAt > config.pushedUpTo && known[r.id] !== r.updatedAt);
  return {
    households: newer(all.households),
    members: newer(all.members),
    expenses: newer(all.expenses),
    settlements: newer(all.settlements),
    recurring: newer(all.recurring),
  };
}

export function pendingCount(state: LedgerState, config: SyncConfig | null): number {
  return config ? countOf(pendingRecords(state, config)) : 0;
}

function chunkRecords(records: LedgerRecords): LedgerRecords[] {
  const chunks: LedgerRecords[] = [];
  let current = emptyRecords();
  let size = 0;
  for (const key of RECORD_KEYS) {
    for (const item of records[key]) {
      (current[key] as unknown[]).push(item);
      size += 1;
      if (size >= CHUNK) {
        chunks.push(current);
        current = emptyRecords();
        size = 0;
      }
    }
  }
  if (size > 0) {
    chunks.push(current);
  }
  return chunks;
}

/** Keeps only remote records for this household that differ from what is already here. */
function onlyChanged(state: LedgerState, remote: LedgerRecords, householdId: string): LedgerRecords {
  const out = emptyRecords();
  for (const key of RECORD_KEYS) {
    const local = new Map((state[key] as { id: string }[]).map((r) => [r.id, strip(r)]));
    for (const item of remote[key] as (LedgerRecords[typeof key][number] & { householdId?: string })[]) {
      const belongs = key === 'households' ? item.id === householdId : item.householdId === householdId;
      const mine = local.get(item.id);
      if (belongs && !(mine && sameRecord(mine, strip(item)))) {
        (out[key] as unknown[]).push(item);
      }
    }
  }
  return out;
}

function strip(record: object): object {
  const { myMemberId: _mine, ...rest } = record as { myMemberId?: string };
  void _mine;
  return rest;
}

/**
 * Local edits that are still waiting to be sent and are about to lose to a different, newer
 * remote version (last writer wins). `waiting` maps record id to the updatedAt of my edit.
 */
export function findOverwritten(
  state: LedgerState,
  remote: LedgerRecords,
  waiting: Map<string, string>,
  at: string,
): ConflictNote[] {
  const notes: ConflictNote[] = [];
  const check = (
    kind: ConflictNote['kind'],
    locals: { id: string; updatedAt: string; deletedAt?: string }[],
    incoming: { id: string; updatedAt: string; deletedAt?: string }[],
    label: (r: never) => string,
  ) => {
    const byId = new Map(locals.map((r) => [r.id, r]));
    for (const item of incoming) {
      const mine = byId.get(item.id);
      if (
        mine &&
        !mine.deletedAt &&
        waiting.get(item.id) === mine.updatedAt &&
        !sameRecord(strip(mine), strip(item)) &&
        pickNewer(mine, item) === item
      ) {
        notes.push({ id: item.id, kind, label: label(mine as never), deleted: item.deletedAt !== undefined, at });
      }
    }
  };
  check('expense', state.expenses, remote.expenses, (e: LedgerState['expenses'][number]) =>
    `${e.note || 'Expense'}, ${formatMoney(e.amountPaise)}`,
  );
  check('payment', state.settlements, remote.settlements, (p: LedgerState['settlements'][number]) =>
    `Payment, ${formatMoney(p.paise)}`,
  );
  check('bill', state.recurring, remote.recurring, (r: LedgerState['recurring'][number]) => r.name);
  return notes;
}

/**
 * Joining replaces this phone's own group household with the shared one. Private friend IOUs stay.
 */
export function adoptSharedHousehold(
  state: LedgerState,
  remote: LedgerRecords,
  householdId: string,
  memberId: string,
): LedgerState {
  const drop = new Set(state.households.filter((h) => h.kind !== 'iou').map((h) => h.id));
  const kept: LedgerState = {
    ...state,
    households: state.households.filter((h) => !drop.has(h.id)),
    members: state.members.filter((m) => !drop.has(m.householdId)),
    expenses: state.expenses.filter((e) => !drop.has(e.householdId)),
    settlements: state.settlements.filter((s) => !drop.has(s.householdId)),
    recurring: state.recurring.filter((r) => !drop.has(r.householdId)),
  };
  const merged = mergeIntoState(kept, onlyChanged(kept, remote, householdId));
  return { ...merged, deviceMemberId: memberId };
}

/** Plain-language text for each failure. No codes, no jargon. */
export function syncErrorMessage(reason: ApiFailure | 'not_shared'): string {
  switch (reason) {
    case 'offline':
      return 'No connection right now. Your changes are saved on this phone and will go up later.';
    case 'unauthorized':
      return 'This phone was signed out of the household. Sign in again with a new invite link. Your ledger here is safe.';
    case 'device_expired':
      return 'This phone has not synced for a long time, so it was signed out. Sign in again with a new invite link. Your ledger here is safe.';
    case 'not_found':
      return 'That phone is already gone.';
    case 'unavailable':
      return 'Sharing is not set up on this server yet. Everything still works on this phone.';
    case 'rate_limited':
      return 'Too many tries. Wait a minute and try again.';
    case 'too_large':
      return 'That is too much to send at once. Try again in a moment.';
    case 'exists':
      return 'This household is already shared from another phone.';
    case 'invalid_invite':
      return 'This invite link is not valid. Ask for a fresh one.';
    case 'expired':
      return 'This invite link has expired. Ask for a fresh one.';
    case 'used':
      return 'This invite link was already used. Ask for a fresh one.';
    case 'member_taken':
      return 'Someone already joined as that person. Pick another name or add yours.';
    case 'unknown_member':
      return 'That person is no longer in the household. Pick again.';
    case 'forbidden':
      return 'The household server refused this action.';
    case 'clock_skew':
      return 'The clock on this phone looks wrong. Set the date and time to automatic and try again.';
    case 'bad_reference':
      return 'Some changes name a person who is not in the household. Reload the household and try again.';
    case 'not_shared':
      return 'This household is only on this phone.';
    default:
      return 'Something went wrong on the server. Try again in a moment.';
  }
}

export const SYNC_BLOCKED_MESSAGE =
  'Sync paused because the server refused these changes. You can remove another person, but you cannot remove yourself or leave the household empty. Review your changes, then retry.';

// ---------- engine ----------

export function createSyncEngine(deps: SyncDeps) {
  async function call<T>(path: string, init: RequestInit, token?: string): Promise<ApiResult<T>> {
    let response: Response;
    try {
      response = await deps.fetchFn(`${deps.baseUrl ?? ''}${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      return { ok: false, reason: 'offline' };
    }
    try {
      const body = (await response.json()) as Reply<T>['body'];
      return body.ok ? { ok: true, data: body.data } : { ok: false, reason: body.reason };
    } catch {
      // A proxy error page or a missing route, not one of our answers.
      return { ok: false, reason: response.status === 403 ? 'forbidden' : response.status === 404 ? 'unavailable' : 'error' };
    }
  }

  const withLabel = () => (deps.deviceLabel ? { deviceLabel: deps.deviceLabel } : {});

  const post = <T>(path: string, body: unknown, token?: string) =>
    call<T>(path, { method: 'POST', body: JSON.stringify(body) }, token);

  /** Merges server records into local state. Returns how many records changed here. */
  function applyRemote(remote: LedgerRecords, householdId: string, waiting: Map<string, string>): number {
    const changed = onlyChanged(deps.getState(), remote, householdId);
    const count = countOf(changed);
    if (count > 0) {
      const notes = findOverwritten(deps.getState(), changed, waiting, deps.now());
      if (notes.length > 0) {
        deps.onConflicts?.(notes);
      }
      deps.updateState((state) => mergeIntoState(state, onlyChanged(state, remote, householdId)));
    }
    return count;
  }

  let inFlight: Promise<SyncOutcome> | null = null;

  async function runOnce(retryBlocked: boolean): Promise<SyncOutcome> {
    await deps.beforeSync?.();
    const config = deps.getConfig();
    if (!config) {
      return { ok: false, reason: 'not_shared' };
    }
    if (config.syncBlocked && !retryBlocked) {
      return { ok: false, reason: 'forbidden' };
    }
    // One millisecond back, so an edit made in the same millisecond is never skipped.
    const startedAt = new Date(Date.parse(deps.now()) - 1).toISOString();
    const pending = pendingRecords(deps.getState(), config);
    const waiting = new Map<string, string>();
    for (const key of ['expenses', 'settlements', 'recurring'] as const) {
      for (const r of pending[key]) {
        waiting.set(r.id, r.updatedAt);
      }
    }
    const chunks = countOf(pending) > 0 ? chunkRecords(pending) : [null];
    let cursor = config.cursor;
    let pulled = 0;
    const known: Record<string, string> = { ...(config.known ?? {}) };

    for (const chunk of chunks) {
      const reply = await post<SyncData>('/api/sync', { since: cursor, ...(chunk ? { records: chunk } : {}) }, config.deviceToken);
      const latest = deps.getConfig();
      if (latest?.deviceToken !== config.deviceToken) {
        return { ok: false, reason: 'not_shared' };
      }
      if (!reply.ok) {
        if (reply.reason === 'forbidden' && !latest.syncBlocked) {
          deps.setConfig({ ...latest, syncBlocked: true });
        }
        return reply;
      }
      pulled += applyRemote(reply.data.records, config.householdId, waiting);
      for (const key of RECORD_KEYS) {
        for (const item of reply.data.records[key]) {
          if (item.updatedAt > startedAt) {
            known[item.id] = item.updatedAt;
          }
        }
      }
      cursor = reply.data.cursor;
    }

    for (const id of Object.keys(known)) {
      if (known[id]! <= startedAt) {
        delete known[id];
      }
    }
    const latest = deps.getConfig();
    if (latest?.deviceToken !== config.deviceToken) {
      // Sharing was stopped while this round trip was running. Do not bring the config back.
      return { ok: true, pushed: countOf(pending), pulled };
    }
    deps.setConfig({
      ...latest,
      cursor,
      pushedUpTo: startedAt,
      lastSyncedAt: deps.now(),
      syncBlocked: undefined,
      known,
    });
    return { ok: true, pushed: countOf(pending), pulled };
  }

  /** Push and pull once. Overlapping calls share one round trip. */
  function sync(retryBlocked = false): Promise<SyncOutcome> {
    inFlight ??= runOnce(retryBlocked).finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  /** Starts sharing the household on this phone. Returns the first invite link. */
  async function startSharing(input: {
    householdId: string;
    name: string;
    memberId: string;
  }): Promise<ApiResult<{ inviteUrl: string }>> {
    const created = await post<CreateData>('/api/households', { ...input, ...withLabel() });
    if (!created.ok) {
      return created;
    }
    deps.setConfig({
      householdId: created.data.householdId,
      deviceToken: created.data.deviceToken,
      memberId: input.memberId,
      cursor: 0,
      pushedUpTo: '',
    });
    const first = await sync();
    if (!first.ok) {
      // The household exists on the server; the next sync will finish the upload.
      return { ok: false, reason: first.reason === 'not_shared' ? 'error' : first.reason };
    }
    return { ok: true, data: { inviteUrl: created.data.inviteUrl } };
  }

  async function newInvite(multiUse: boolean): Promise<ApiResult<InviteData>> {
    const config = deps.getConfig();
    if (!config) {
      return { ok: false, reason: 'unauthorized' };
    }
    return post<InviteData>('/api/invites', { multiUse }, config.deviceToken);
  }

  /** A one-time link that moves one person to a new phone. Opening it signs out their old phone. */
  async function moveInvite(memberId: string): Promise<ApiResult<InviteData>> {
    const config = deps.getConfig();
    if (!config) {
      return { ok: false, reason: 'unauthorized' };
    }
    return post<InviteData>('/api/invites', { moveMemberId: memberId }, config.deviceToken);
  }

  async function listDevices(): Promise<ApiResult<{ devices: DeviceView[] }>> {
    const config = deps.getConfig();
    if (!config) {
      return { ok: false, reason: 'unauthorized' };
    }
    return call<{ devices: DeviceView[] }>('/api/devices', { method: 'GET' }, config.deviceToken);
  }

  /** Signs out one other phone. Their person and everything they added stays. */
  async function removeDevice(deviceId: string): Promise<ApiResult<{ removed: true }>> {
    const config = deps.getConfig();
    if (!config) {
      return { ok: false, reason: 'unauthorized' };
    }
    return post<{ removed: true }>('/api/devices/remove', { deviceId }, config.deviceToken);
  }

  const peek = (token: string) => post<PeekData>('/api/invites/peek', { token });

  /** Joins a household from an invite link, replacing this phone's own group household. */
  async function join(
    token: string,
    claim: { memberId: string } | { newMemberName: string },
  ): Promise<ApiResult<{ householdId: string }>> {
    const reply = await post<RedeemData>('/api/invites/redeem', { token, ...claim, ...withLabel() });
    if (!reply.ok) {
      return reply;
    }
    const { data } = reply;
    deps.updateState((state) => adoptSharedHousehold(state, data.records, data.householdId, data.memberId));
    deps.setConfig({
      householdId: data.householdId,
      deviceToken: data.deviceToken,
      memberId: data.memberId,
      cursor: data.cursor,
      pushedUpTo: deps.now(),
      lastSyncedAt: deps.now(),
    });
    return { ok: true, data: { householdId: data.householdId } };
  }

  /**
   * Stops syncing on this phone. The ledger stays; nothing is deleted. The local sync state is
   * cleared first and always, then the server is told so the member can be claimed again.
   * Resolves to false when the server could not be reached (the phone still stopped).
   */
  async function stopSharing(): Promise<boolean> {
    const config = deps.getConfig();
    deps.setConfig(null);
    if (!config) {
      return true;
    }
    const reply = await post<{ left: true }>('/api/devices/leave', {}, config.deviceToken);
    // "unauthorized" means the server already dropped this phone, which is the goal.
    return reply.ok || isSignedOut(reply.reason);
  }

  return { sync, startSharing, newInvite, moveInvite, listDevices, removeDevice, peek, join, stopSharing };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;

// ---------- browser wiring ----------

const listeners = new Set<() => void>();
let configSnapshot: SyncConfig | null | undefined;

function readConfig(): SyncConfig | null {
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    const parsed = raw ? (JSON.parse(raw) as SyncConfig) : null;
    return parsed && typeof parsed.deviceToken === 'string' && typeof parsed.householdId === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function getSyncConfig(): SyncConfig | null {
  if (typeof localStorage === 'undefined') {
    return null;
  }
  return (configSnapshot ??= readConfig());
}

export function getServerSyncConfig(): SyncConfig | null {
  return null;
}

export function setSyncConfig(config: SyncConfig | null): void {
  configSnapshot = config;
  try {
    if (config) {
      localStorage.setItem(SYNC_KEY, JSON.stringify(config));
    } else {
      localStorage.removeItem(SYNC_KEY);
    }
  } catch {
    // Storage blocked: sync keeps working for this session only.
  }
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSyncConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
