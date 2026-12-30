import { after } from 'next/server';
import { getRepo } from './index';
import { pushFromEnv } from './push';
import { clientIpFrom } from './ip';
import { getDeviceLimiter, getOpenLimiter } from './limiter';
import { fail, readLimitedJson, type Deps, type Reply } from './handlers';

/** Glue shared by the sharing routes: builds deps, reads bodies, writes JSON. */

export async function depsFor(request: Request): Promise<Deps> {
  const origin = process.env.APP_ORIGIN?.trim() || new URL(request.url).origin;
  return {
    repo: await getRepo(),
    limiter: getOpenLimiter(),
    deviceLimiter: getDeviceLimiter(),
    ip: clientIpFrom(request),
    origin,
    push: pushFromEnv(),
    defer: (task) => after(task),
    cronSecret: process.env.CRON_SECRET?.trim() || null,
  };
}

export function respond<T>(reply: Reply<T>): Response {
  return Response.json(reply.body, { status: reply.status, headers: { 'cache-control': 'no-store' } });
}

/** Runs a route body. Storage that cannot start (for example no database on serverless) is a 503, never a crash. */
export async function route<T>(
  request: Request,
  withBody: boolean,
  run: (body: unknown, deps: Deps) => Promise<Reply<T>>,
): Promise<Response> {
  let body: unknown = {};
  if (withBody) {
    const read = await readLimitedJson(request);
    if (read === undefined) {
      return respond(fail('too_large'));
    }
    if (read === null) {
      return respond(fail('bad_input'));
    }
    body = read;
  }
  try {
    return respond(await run(body, await depsFor(request)));
  } catch {
    return respond(fail('unavailable'));
  }
}
