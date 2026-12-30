import { handleCronReminders } from '@/lib/server/handlers';
import { route } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

/** Called by Vercel Cron (see vercel.json) with `Authorization: Bearer $CRON_SECRET`. */
export function GET(request: Request): Promise<Response> {
  return route(request, false, (_body, deps) => handleCronReminders(request.headers.get('authorization'), deps));
}
