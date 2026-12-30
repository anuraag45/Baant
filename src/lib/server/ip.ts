/**
 * Client address used as the rate limit key.
 *
 * X-Forwarded-For is written by the client, so it is ignored unless TRUST_PROXY says how many
 * proxies sit in front of the app. With TRUST_PROXY=1 the last entry (added by your one proxy) is
 * used, with 2 the second to last, and so on. Without it every caller shares one bucket, which is
 * safe but coarse. Never set TRUST_PROXY when the app is reachable without the proxy.
 */
export function clientIpFrom(request: Request, env: string | undefined = process.env.TRUST_PROXY): string {
  const hops = Number.parseInt(env ?? '', 10);
  if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
    return 'local';
  }
  const parts = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const entry = parts[parts.length - hops];
  return entry && entry.length <= 64 ? entry : 'local';
}
