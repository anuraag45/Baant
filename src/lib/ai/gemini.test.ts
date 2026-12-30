import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callGemini } from './gemini';

const request = { prompt: 'hello', schema: { type: 'OBJECT' } };

function geminiBody(json: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }] }), {
    status: 200,
  });
}

describe('callGemini', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GEMINI_API_KEY', 'fake-test-key');
    vi.stubEnv('GEMINI_MODEL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns parsed JSON and sends the key only as a header', async () => {
    fetchMock.mockResolvedValue(geminiBody({ drafts: [] }));
    const result = await callGemini(request);
    expect(result).toEqual({ ok: true, data: { drafts: [] } });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('fake-test-key');
    expect(url).not.toContain('fake-test-key');
    const sent = JSON.parse(init.body as string);
    expect(sent.generationConfig).toMatchObject({ temperature: 0, responseMimeType: 'application/json' });
    expect(JSON.stringify(sent)).not.toContain('fake-test-key');
  });

  it('uses GEMINI_MODEL when set and sends an image as inline data', async () => {
    vi.stubEnv('GEMINI_MODEL', 'gemini-test-model');
    fetchMock.mockResolvedValue(geminiBody({}));
    await callGemini({ ...request, image: { mimeType: 'image/jpeg', data: 'AAAA' } });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/models/gemini-test-model:generateContent');
    expect(JSON.parse(init.body as string).contents[0].parts[1]).toEqual({
      inline_data: { mime_type: 'image/jpeg', data: 'AAAA' },
    });
  });

  it('reports no_key without calling the network', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'no_key' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps 429 to quota and does not retry', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 429 }));
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'quota' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries once on 5xx and can recover', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 })).mockResolvedValueOnce(geminiBody({ ok: 1 }));
    expect(await callGemini(request)).toEqual({ ok: true, data: { ok: 1 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up after one retry on repeated 5xx', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 500 }));
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'error' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 400', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 400 }));
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'error' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps malformed JSON to bad_output', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not json {' }] } }] }), { status: 200 }),
    );
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'bad_output' });
  });

  it('maps an empty answer to bad_output', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ candidates: [] }), { status: 200 }));
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'bad_output' });
  });

  it('times out after the limit', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const pending = callGemini(request);
    await vi.advanceTimersByTimeAsync(8001);
    expect(await pending).toEqual({ ok: false, reason: 'timeout' });
  });

  it('maps a network failure to error', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await callGemini(request)).toEqual({ ok: false, reason: 'error' });
  });
});
