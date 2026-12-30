/** Tiny fixed-window limiter for unauthenticated endpoints. In memory, per process. */
export type Limiter = { hit: (key: string) => boolean };

export function createLimiter(max: number, windowMs: number, now: () => number = Date.now): Limiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    hit(key) {
      const t = now();
      const current = windows.get(key);
      if (!current || t - current.start >= windowMs) {
        if (windows.size > 2000) {
          for (const [k, w] of windows) {
            if (t - w.start >= windowMs) {
              windows.delete(k);
            }
          }
        }
        windows.set(key, { start: t, count: 1 });
        return true;
      }
      current.count += 1;
      return current.count <= max;
    },
  };
}

let shared: Limiter | undefined;

/** 30 unauthenticated calls per minute per IP (create, peek, redeem). */
export function getOpenLimiter(): Limiter {
  shared ??= createLimiter(30, 60_000);
  return shared;
}

let sharedDevice: Limiter | undefined;

/** 120 authenticated calls (sync, new invite) per minute per device. */
export function getDeviceLimiter(): Limiter {
  sharedDevice ??= createLimiter(120, 60_000);
  return sharedDevice;
}
