import { clientIp, handleReceipt, readJson } from '@/lib/ai/handlers';
import { getGuard } from '@/lib/ai/guard';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const reply = await handleReceipt(await readJson(request), { ip: clientIp(request), guard: getGuard() });
  return Response.json(reply.body, { status: reply.status, headers: { 'cache-control': 'no-store' } });
}
