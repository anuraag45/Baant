import { handleListDevices } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return route(request, false, (_body, deps) => handleListDevices(request.headers.get('authorization'), deps));
}
