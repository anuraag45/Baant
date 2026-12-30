import { handlePushSubscribe, handlePushUnsubscribe } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return route(request, true, (body, deps) => handlePushSubscribe(request.headers.get('authorization'), body, deps));
}

export function DELETE(request: Request): Promise<Response> {
  return route(request, false, (_body, deps) => handlePushUnsubscribe(request.headers.get('authorization'), deps));
}
