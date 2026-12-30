import { handleCreateHousehold } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return route(request, true, handleCreateHousehold);
}
