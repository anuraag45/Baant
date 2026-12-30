import { checkHealth } from '@/lib/server/health';
import { getRepo } from '@/lib/server/index';

export const dynamic = 'force-dynamic';

/** Uptime check: 200 when shared storage answers, 503 when it does not. */
export async function GET(): Promise<Response> {
  const health = await checkHealth(process.env, getRepo);
  return Response.json(health, { status: health.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
