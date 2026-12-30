import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as parseRoute } from '@/app/api/ai/parse/route';
import { POST as receiptRoute } from '@/app/api/ai/receipt/route';
import { POST as recapRoute } from '@/app/api/ai/recap/route';
import { resetSharedGuard } from './guard';

const members = ['Aman', 'Riya', 'Sam'];
const base = { members, meName: 'Aman', today: '2025-06-15' };

function post(route: (r: Request) => Promise<Response>, body: unknown, ip = '9.9.9.9') {
  return route(
    new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    }),
  );
}

function gemini(json: unknown): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(json) }] } }] }), {
    status: 200,
  });
}

const aiDraft = {
  drafts: [
    { amount: '640', note: 'Dinner at Truffles', date: '2025-06-14', paidBy: 'Riya', splitWith: ['sam', 'Nobody'], category: 'food' },
  ],
};

describe('AI routes', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    resetSharedGuard();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GEMINI_API_KEY', 'fake-test-key');
    vi.stubEnv('AI_CACHE_FILE', 'off');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('parse', () => {
    it('answers from the local parser without calling fetch when confident', async () => {
      const res = await post(parseRoute, { ...base, text: 'Paid 1,250 for Blinkit groceries, split with Riya and Sam' });
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.ok).toBe(true);
      expect(json.data.source).toBe('local');
      expect(json.data.drafts[0].amountPaise).toBe(125000);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not call fetch when the user asks to stay offline', async () => {
      const res = await post(parseRoute, { ...base, text: 'dinner at that new place yesterday 640', offline: true });
      const json = await res.json();
      expect(json.data.aiSkipped).toBe('offline');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('asks Gemini when local is unsure and validates the answer', async () => {
      fetchMock.mockResolvedValue(gemini(aiDraft));
      const res = await post(parseRoute, { ...base, text: 'dinner at that new place yesterday 640 Riya covered' });
      const json = await res.json();
      expect(json.data.source).toBe('ai');
      expect(json.data.drafts[0]).toMatchObject({
        amountPaise: 64000,
        payer: 'Riya',
        splitWith: ['Sam'],
        date: '2025-06-14',
        categoryId: 'food',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('serves a repeat from cache with no second fetch', async () => {
      fetchMock.mockResolvedValue(gemini(aiDraft));
      const body = { ...base, text: 'dinner at that new place yesterday 640 Riya covered' };
      await post(parseRoute, body);
      const again = await (await post(parseRoute, body)).json();
      expect(again.data.source).toBe('ai');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('blocks the 11th Gemini request from one IP and still returns local drafts', async () => {
      fetchMock.mockImplementation(async () => gemini(aiDraft));
      for (let i = 0; i < 10; i++) {
        const res = await post(parseRoute, { ...base, text: `something odd happened on trip ${i} 5${i}` });
        expect((await res.json()).data.source).toBe('ai');
      }
      const eleventh = await post(parseRoute, { ...base, text: 'something odd happened on trip 11 99' });
      const json = await eleventh.json();
      expect(json.ok).toBe(true);
      expect(json.data).toMatchObject({ source: 'local', aiSkipped: 'quota' });
      expect(fetchMock).toHaveBeenCalledTimes(10);
    });

    it('falls back to local drafts when Gemini says quota', async () => {
      fetchMock.mockResolvedValue(new Response('{}', { status: 429 }));
      const json = await (await post(parseRoute, { ...base, text: 'Blinkit 450 for the flat' })).json();
      expect(json.ok).toBe(true);
      expect(json.data).toMatchObject({ source: 'local', aiSkipped: 'quota' });
      expect(json.data.drafts[0].amountPaise).toBe(45000);
    });

    it('fails with no_key when nothing was read locally and there is no key', async () => {
      vi.stubEnv('GEMINI_API_KEY', '');
      const res = await post(parseRoute, { ...base, text: 'we should talk about the flat soon please' });
      expect(await res.json()).toEqual({ ok: false, reason: 'no_key' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reports bad_output when Gemini returns nonsense', async () => {
      fetchMock.mockResolvedValue(gemini({ drafts: [{ amount: 'lots', note: 'x', category: 'food' }] }));
      const res = await post(parseRoute, { ...base, text: 'we should talk about the flat soon please' });
      expect(await res.json()).toEqual({ ok: false, reason: 'bad_output' });
    });

    it('rejects too long text and bad input', async () => {
      const long = await post(parseRoute, { ...base, text: 'x'.repeat(2001) });
      expect(long.status).toBe(413);
      expect((await long.json()).reason).toBe('too_large');
      const bad = await post(parseRoute, { text: 5 });
      expect(bad.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('receipt', () => {
    const image = 'A'.repeat(400);
    const body = { image, mimeType: 'image/jpeg', today: '2025-06-15' };

    it('returns a validated draft with matching line items', async () => {
      fetchMock.mockResolvedValue(
        gemini({
          merchant: 'DMart',
          date: '2025-06-13',
          total: '350.50',
          items: [
            { name: 'Atta', amount: '250' },
            { name: 'Dal', amount: '100.50' },
          ],
        }),
      );
      const json = await (await post(receiptRoute, body)).json();
      expect(json.ok).toBe(true);
      expect(json.data.draft).toMatchObject({
        amountPaise: 35050,
        note: 'DMart',
        date: '2025-06-13',
        categoryId: 'groceries',
      });
      expect(json.data.draft.items).toHaveLength(2);
    });

    it('drops line items that do not add up to the total', async () => {
      fetchMock.mockResolvedValue(gemini({ merchant: 'Cafe', total: '300', items: [{ name: 'Tea', amount: '10' }] }));
      const json = await (await post(receiptRoute, body)).json();
      expect(json.data.draft.items).toEqual([]);
    });

    it('rejects absurd totals', async () => {
      fetchMock.mockResolvedValue(gemini({ merchant: 'Shop', total: '99999999' }));
      expect(await (await post(receiptRoute, body)).json()).toEqual({ ok: false, reason: 'bad_output' });
    });

    it('rejects a future or invalid date by dropping it, not the receipt', async () => {
      fetchMock.mockResolvedValue(gemini({ merchant: 'Shop', total: '100', date: '2031-01-01' }));
      const json = await (await post(receiptRoute, body)).json();
      expect(json.data.draft.date).toBeNull();
    });

    it('says no_key without a key and never fetches', async () => {
      vi.stubEnv('GEMINI_API_KEY', '');
      expect(await (await post(receiptRoute, body)).json()).toEqual({ ok: false, reason: 'no_key' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects oversized images before any call', async () => {
      const res = await post(receiptRoute, { ...body, image: 'A'.repeat(1_572_865) });
      expect(res.status).toBe(413);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('caches the same photo', async () => {
      fetchMock.mockResolvedValue(gemini({ merchant: 'Shop', total: '100' }));
      await post(receiptRoute, body);
      await post(receiptRoute, body);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('recap', () => {
    const body = {
      householdId: 'h1',
      month: '2025-06',
      total: '₹48,200',
      totalPaise: 4820000,
      categories: [{ label: 'Rent', amount: '₹30,000', changePct: null }],
      changePct: 4,
      facts: ['Rent and food were 71% of ₹48,200.'],
    };

    it('returns friendly prose and caches it per household-month', async () => {
      fetchMock.mockResolvedValue(gemini({ text: 'Rent led the month at ₹30,000. Spending is up 4% overall.' }));
      const first = await (await post(recapRoute, body)).json();
      const second = await (await post(recapRoute, body)).json();
      expect(first.data.text).toContain('Rent led');
      expect(second.data.text).toBe(first.data.text);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('maps a timeout-like failure to the typed result', async () => {
      fetchMock.mockRejectedValue(new TypeError('network'));
      expect(await (await post(recapRoute, body)).json()).toEqual({ ok: false, reason: 'error' });
    });

    it('does not spend a call on an empty month', async () => {
      const res = await post(recapRoute, { ...body, totalPaise: 0 });
      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
