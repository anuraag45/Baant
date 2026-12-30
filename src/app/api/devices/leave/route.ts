import { handleLeave } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return route(request, false, (_body, deps) => handleLeave(request.headers.get('authorization'), deps));
}
