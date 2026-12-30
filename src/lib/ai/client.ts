import { localParse } from './localParse';
import { MAX_TEXT_CHARS } from './limits';
import type { ApiResult, ParseContext, ParseData, ReceiptDraft } from './types';

/** Browser helpers for the AI routes. Every call is started by an explicit button press. */

async function post<T>(url: string, body: unknown, timeoutMs: number): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await response.json()) as ApiResult<T>;
    return json && typeof json === 'object' && 'ok' in json ? json : { ok: false, reason: 'error' };
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Local first. Offline or unreachable server still gives on-device results. */
export async function parseText(text: string, ctx: ParseContext): Promise<ApiResult<ParseData>> {
  const clipped = text.trim();
  if (clipped.length > MAX_TEXT_CHARS) {
    return { ok: false, reason: 'too_large' };
  }
  const onDevice = (): ApiResult<ParseData> => {
    const local = localParse(clipped, ctx);
    return { ok: true, data: { drafts: local.drafts, source: 'local', aiSkipped: 'offline' } };
  };
  if (isOffline()) {
    return onDevice();
  }
  const result = await post<ParseData>('/api/ai/parse', { text: clipped, ...ctx }, 15000);
  if (!result.ok && (result.reason === 'error' || result.reason === 'timeout')) {
    const local = onDevice();
    if (local.ok && local.data.drafts.length > 0) {
      return local;
    }
  }
  return result;
}

export async function scanReceipt(image: { data: string; mimeType: string }, today: string): Promise<ApiResult<{ draft: ReceiptDraft }>> {
  if (isOffline()) {
    return { ok: false, reason: 'error' };
  }
  return post('/api/ai/receipt', { image: image.data, mimeType: image.mimeType, today }, 25000);
}

export type RecapRequest = {
  householdId: string;
  month: string;
  total: string;
  totalPaise: number;
  categories: { label: string; amount: string; changePct: number | null }[];
  changePct: number | null;
  facts: string[];
};

export async function friendlyRecap(request: RecapRequest): Promise<ApiResult<{ text: string }>> {
  return post('/api/ai/recap', request, 15000);
}
