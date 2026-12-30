import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Cost guard for Gemini: content-hash cache, rate limits and input caps. */

export const MAX_TEXT_CHARS = 2000;
export const MAX_IMAGE_BASE64_CHARS = 1_572_864;

export function hashKey(task: string, ...parts: string[]): string {
  const hash = createHash('sha256');
  hash.update(task);
  for (const part of parts) {
    hash.update('\u0000');
    hash.update(part);
  }
  return hash.digest('hex');
}

export type GuardOptions = {
  perMinute: number;
  perDay: number;
  cacheSize: number;
  /** File used to keep the cache across restarts. Omit to keep it in memory only. */
  cacheFile?: string;
  now?: () => number;
};

export type Allowance = { ok: true } | { ok: false; scope: 'minute' | 'day' };

export type AiGuard = {
  cacheGet: (key: string) => unknown;
  cacheSet: (key: string, value: unknown) => void;
  /** Counts one Gemini call. Call only when a request is really about to go out. */
  allow: (ip: string) => Allowance;
};

function readEnvInt(name: string, fallback: number): number {
  const parsed = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function createGuard(options: GuardOptions): AiGuard {
  const now = options.now ?? Date.now;
  const cache = new Map<string, unknown>();
  let loaded = false;
  const hits = new Map<string, number[]>();
  let day = '';
  let dayCount = 0;

  const load = () => {
    if (loaded) {
      return;
    }
    loaded = true;
    if (!options.cacheFile) {
      return;
    }
    try {
      const saved = JSON.parse(fs.readFileSync(options.cacheFile, 'utf8')) as Record<string, unknown>;
      for (const [k, v] of Object.entries(saved)) {
        cache.set(k, v);
      }
    } catch {
      // No cache file yet, or it is unreadable. Start empty.
    }
  };

  const save = () => {
    if (!options.cacheFile) {
      return;
    }
    try {
      fs.mkdirSync(path.dirname(options.cacheFile), { recursive: true });
      fs.writeFileSync(options.cacheFile, JSON.stringify(Object.fromEntries(cache)));
    } catch {
      // The cache is an optimisation. Ignore disk problems.
    }
  };

  return {
    cacheGet(key) {
      load();
      if (!cache.has(key)) {
        return undefined;
      }
      const value = cache.get(key);
      // Refresh recency: Map keeps insertion order, so re-insert.
      cache.delete(key);
      cache.set(key, value);
      return value;
    },
    cacheSet(key, value) {
      load();
      cache.delete(key);
      cache.set(key, value);
      while (cache.size > options.cacheSize) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        cache.delete(oldest);
      }
      save();
    },
    allow(ip) {
      const t = now();
      const today = new Date(t).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        dayCount = 0;
      }
      if (dayCount >= options.perDay) {
        return { ok: false, scope: 'day' };
      }
      const recent = (hits.get(ip) ?? []).filter((time) => t - time < 60_000);
      if (recent.length >= options.perMinute) {
        hits.set(ip, recent);
        return { ok: false, scope: 'minute' };
      }
      recent.push(t);
      hits.set(ip, recent);
      dayCount += 1;
      if (hits.size > 1000) {
        for (const [key, times] of hits) {
          if (times.every((time) => t - time >= 60_000)) {
            hits.delete(key);
          }
        }
      }
      return { ok: true };
    },
  };
}

let shared: AiGuard | null = null;

/** Process-wide guard configured from env: AI_RATE_PER_MIN, AI_DAILY_LIMIT, AI_CACHE_FILE ("off" disables). */
export function getGuard(): AiGuard {
  if (!shared) {
    const file = process.env.AI_CACHE_FILE?.trim();
    const useFile = file !== 'off' && process.env.NODE_ENV !== 'test';
    shared = createGuard({
      perMinute: readEnvInt('AI_RATE_PER_MIN', 10),
      perDay: readEnvInt('AI_DAILY_LIMIT', 200),
      cacheSize: 300,
      ...(useFile ? { cacheFile: file || path.join(process.cwd(), '.data', 'ai-cache.json') } : {}),
    });
  }
  return shared;
}

/** For tests. */
export function resetSharedGuard(): void {
  shared = null;
}
