import { z } from 'zod';
import { MAX_PAISE } from './amountText';
import { hasGeminiKey } from './gemini';
import { MAX_IMAGE_BASE64_CHARS, MAX_TEXT_CHARS, hashKey, type AiGuard } from './guard';
import { localParse } from './localParse';
import { parseWithGemini, recapWithGemini, scanReceiptWithGemini } from './tasks';
import {
  LOCAL_CONFIDENT,
  type AiFailure,
  type ApiResult,
  type ParseData,
  type ReceiptDraft,
  type RouteFailure,
} from './types';

/** Framework-free request handlers. The route files only adapt Request and Response around these. */

export type Reply<T> = { status: number; body: ApiResult<T> };
export type HandlerDeps = { ip: string; guard: AiGuard };

const STATUS: Record<RouteFailure, number> = {
  no_key: 503,
  quota: 429,
  timeout: 504,
  bad_output: 502,
  error: 502,
  bad_input: 400,
  too_large: 413,
};

function fail<T>(reason: RouteFailure): Reply<T> {
  return { status: STATUS[reason], body: { ok: false, reason } };
}

function ok<T>(data: T): Reply<T> {
  return { status: 200, body: { ok: true, data } };
}

function tooLarge(error: z.ZodError): boolean {
  return error.issues.some((i) => i.code === 'too_big');
}

const today = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const name = z.string().trim().min(1).max(40);

// ---------- /api/ai/parse ----------

const parseBody = z.object({
  text: z.string().trim().min(1).max(MAX_TEXT_CHARS),
  members: z.array(name).max(20),
  meName: name.optional(),
  today,
  offline: z.boolean().optional(),
});

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export async function handleParse(body: unknown, deps: HandlerDeps): Promise<Reply<ParseData>> {
  const input = parseBody.safeParse(body);
  if (!input.success) {
    return fail(tooLarge(input.error) ? 'too_large' : 'bad_input');
  }
  const { text, members, meName, offline } = input.data;
  const ctx = { members, ...(meName ? { meName } : {}), today: input.data.today };
  const local = localParse(text, ctx);

  // Local first. Confident answers, credit SMS and "stay offline" never cost a Gemini call.
  const confident = local.drafts.length > 0 && local.confidence >= LOCAL_CONFIDENT;
  const nothingToGain = local.drafts.length > 0 && wordCount(text) < 3;
  if (confident || local.incoming || nothingToGain || offline) {
    return ok({ drafts: local.drafts, source: 'local', ...(offline ? { aiSkipped: 'offline' as const } : {}) });
  }

  const withLocalFallback = (reason: AiFailure): Reply<ParseData> =>
    local.drafts.length > 0
      ? ok({ drafts: local.drafts, source: 'local', aiSkipped: reason })
      : fail(reason);

  if (!hasGeminiKey()) {
    return withLocalFallback('no_key');
  }
  const key = hashKey('parse', text, members.join('|'), meName ?? '', ctx.today);
  const cached = deps.guard.cacheGet(key) as ParseData | undefined;
  if (cached) {
    return ok(cached);
  }
  if (!deps.guard.allow(deps.ip).ok) {
    return withLocalFallback('quota');
  }
  const result = await parseWithGemini({ text, members, ...(meName ? { meName } : {}), today: ctx.today });
  if (!result.ok) {
    return withLocalFallback(result.reason);
  }
  const data: ParseData = { drafts: result.data, source: 'ai' };
  deps.guard.cacheSet(key, data);
  return ok(data);
}

// ---------- /api/ai/receipt ----------

const receiptBody = z.object({
  image: z
    .string()
    .min(100)
    .max(MAX_IMAGE_BASE64_CHARS)
    .regex(/^[A-Za-z0-9+/=]+$/),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  today,
});

export async function handleReceipt(body: unknown, deps: HandlerDeps): Promise<Reply<{ draft: ReceiptDraft }>> {
  const input = receiptBody.safeParse(body);
  if (!input.success) {
    return fail(tooLarge(input.error) ? 'too_large' : 'bad_input');
  }
  if (!hasGeminiKey()) {
    return fail('no_key');
  }
  const { image, mimeType, today: day } = input.data;
  const key = hashKey('receipt', mimeType, image, day);
  const cached = deps.guard.cacheGet(key) as { draft: ReceiptDraft } | undefined;
  if (cached) {
    return ok(cached);
  }
  if (!deps.guard.allow(deps.ip).ok) {
    return fail('quota');
  }
  const result = await scanReceiptWithGemini({ mimeType, data: image, today: day });
  if (!result.ok) {
    return fail(result.reason);
  }
  const data = { draft: result.data };
  deps.guard.cacheSet(key, data);
  return ok(data);
}

// ---------- /api/ai/recap ----------

const recapBody = z.object({
  householdId: z.string().min(1).max(80),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  total: z.string().min(1).max(30),
  totalPaise: z.number().int().min(0).max(MAX_PAISE * 100),
  categories: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        amount: z.string().min(1).max(30),
        changePct: z.number().int().nullable(),
      }),
    )
    .max(9),
  changePct: z.number().int().nullable(),
  facts: z.array(z.string().max(200)).max(6),
});

export async function handleRecap(body: unknown, deps: HandlerDeps): Promise<Reply<{ text: string }>> {
  const input = recapBody.safeParse(body);
  if (!input.success) {
    return fail(tooLarge(input.error) ? 'too_large' : 'bad_input');
  }
  const { householdId, month, totalPaise, ...rest } = input.data;
  if (totalPaise === 0) {
    return fail('bad_input');
  }
  if (!hasGeminiKey()) {
    return fail('no_key');
  }
  // One answer per household-month and set of figures. New spending changes the figures and re-asks.
  const key = hashKey('recap', householdId, month, JSON.stringify(rest));
  const cached = deps.guard.cacheGet(key) as { text: string } | undefined;
  if (cached) {
    return ok(cached);
  }
  if (!deps.guard.allow(deps.ip).ok) {
    return fail('quota');
  }
  const result = await recapWithGemini({ month, ...rest });
  if (!result.ok) {
    return fail(result.reason);
  }
  const data = { text: result.data };
  deps.guard.cacheSet(key, data);
  return ok(data);
}

/** Best effort client address for the per-IP limiter. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || 'local';
}

export async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > 2_200_000) {
    return null;
  }
  try {
    return await request.json();
  } catch {
    return null;
  }
}
