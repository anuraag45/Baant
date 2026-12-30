import { handleSync } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  const since = Number(new URL(request.url).searchParams.get('since') ?? 0);
  return route(request, false, (_body, deps) =>
    handleSync(request.headers.get('authorization'), { since: Number.isFinite(since) ? Math.trunc(since) : -1 }, deps),
  );
}

export function POST(request: Request): Promise<Response> {
  return route(request, true, (body, deps) => handleSync(request.headers.get('authorization'), body, deps));
}
