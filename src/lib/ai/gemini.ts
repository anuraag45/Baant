import type { AiFailure, AiResult } from './types';

/**
 * Minimal Gemini REST client. Server only: the key is read from process.env at call time and is
 * never logged, returned or put in an error. Prompts are never logged either.
 */

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_TIMEOUT_MS = 8000;

export type GeminiRequest = {
  prompt: string;
  image?: { mimeType: string; data: string };
  /** Gemini responseSchema (OpenAPI subset). */
  schema: Record<string, unknown>;
  timeoutMs?: number;
};

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function modelName(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured && /^[\w.-]+$/.test(configured) ? configured : DEFAULT_MODEL;
}

function failureForStatus(status: number): AiFailure {
  if (status === 429) {
    return 'quota';
  }
  if (status === 401 || status === 403) {
    return 'no_key';
  }
  return 'error';
}

function extractJson(payload: unknown): unknown {
  const parts = (payload as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })?.candidates?.[0]
    ?.content?.parts;
  const text = (parts ?? [])
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
    .trim();
  if (!text) {
    throw new Error('empty');
  }
  return JSON.parse(text);
}

async function attempt(request: GeminiRequest, key: string): Promise<AiResult<unknown> & { retry?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const parts: Record<string, unknown>[] = [{ text: request.prompt }];
    if (request.image) {
      parts.push({ inline_data: { mime_type: request.image.mimeType, data: request.image.data } });
    }
    const response = await fetch(`${ENDPOINT}/${modelName()}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: request.schema,
        },
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, reason: failureForStatus(response.status), retry: response.status >= 500 };
    }
    try {
      return { ok: true, data: extractJson(await response.json()) };
    } catch {
      return { ok: false, reason: 'bad_output' };
    }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return { ok: false, reason: aborted ? 'timeout' : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/** Asks Gemini for structured JSON. One retry, and only for 5xx answers. */
export async function callGemini(request: GeminiRequest): Promise<AiResult<unknown>> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    return { ok: false, reason: 'no_key' };
  }
  let result = await attempt(request, key);
  if (!result.ok && result.retry) {
    result = await attempt(request, key);
  }
  return result.ok ? { ok: true, data: result.data } : { ok: false, reason: result.reason };
}
