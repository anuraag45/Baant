import { handlePushConfig } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return route(request, false, async (_body, deps) => handlePushConfig(deps));
}
