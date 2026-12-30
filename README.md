# Baant

Baant (बाँट, "to share") is shared money for Indian flatmates and friend groups. Log a shared expense in 3 taps, see exactly who owes whom, and settle on UPI in one tap.

## Run it

```bash
npm install
cp .env.example .env.local   # only if you do not have one; then add your Gemini key
npm run dev                  # http://localhost:3000
```

Requires Node 20+ (developed on Node 24, npm 11).

## Environment variables

| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Server-only key for paste-anything and receipt parsing. Optional: the local parser works without it. |
| `GEMINI_MODEL` | Model name. Defaults to `gemini-3.5-flash-lite`. |
| `AI_RATE_PER_MIN` | Optional. Gemini calls allowed per IP per minute. Default 10. |
| `AI_DAILY_LIMIT` | Optional. Gemini calls allowed per day across all users of this server. Default 200. |
| `AI_CACHE_FILE` | Optional. Path of the AI answer cache. Defaults to `.data/ai-cache.json`. Set `off` for memory only. |
| `DATABASE_URL` | Optional PostgreSQL URL. When empty, shared households are stored as JSON files in `.data/`. |
| `APP_ORIGIN` | Public origin used to build invite links. |

`.env.local` is git-ignored. Never commit it. `.env.example` holds placeholders only.

## Verify

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

## How sharing works

A household lives on your phone first and works fully offline. To share it, create an invite link and send it to your flatmates. Each person opens the link, picks who they are, and sees the same ledger. Records are merged per id, last writer wins by `updatedAt`, so two phones that edit offline converge once they sync. There are no accounts: identity is the member you chose, remembered on that device.

## Paste anything, scan a receipt

In Quick Add, tap **Paste or scan**. Paste a WhatsApp message or UPI SMS and tap **Read it**, or tap **Scan a receipt** and take a photo. You get an editable draft: **Add** saves it in one tap, **Edit** opens it in the keypad form. Nothing is sent on keystroke, only on those buttons. On Recap, **Say it in friendlier words** rewrites the month summary.

How it decides, cheapest first:

1. **On your phone and server, no Gemini.** `src/lib/ai/localParse.ts` reads amounts (`1,250`, `₹1,25,000`, `2k`, `1.5 lakh`, `Rs.450.00`), merchants from UPI SMS, dates (`today`, `kal`, `parso`, `12-06-25`, `3 Jun`), payers (`I paid`, `Riya paid`, `maine`, `Riya ne diye`), and who to split with, matched to your household member names. If it is sure (confidence 0.7 or more), that is the answer.
2. **Gemini, only when needed.** Unsure text goes to `/api/ai/parse`. Receipt photos go to `/api/ai/receipt`. Model: `GEMINI_MODEL`, default `gemini-3.5-flash-lite` (`gemini-2.5-flash` is not available to new users). The client uses the REST API with JSON output, a response schema, temperature 0, an 8 second limit (15 for photos) and one retry on server errors only.
3. **Fallbacks.** On quota, timeout, bad output, no key or offline, the app keeps anything the local parser read and says so ("Smart reading is resting, so I used on-device reading"). If nothing was read it shows "Couldn't read that, enter manually". Credit SMS ("credited") are not turned into expenses.

Limits that keep the free tier safe:

- Input caps: 2,000 characters of text, about 1.5 MB of base64 for a photo. The browser shrinks photos to 1280px JPEG first.
- Cache: SHA-256 of the task and input, in memory (LRU, 300 entries) and in `.data/ai-cache.json`. The same message or photo never costs a second call. Recap answers are cached per household, month and figures, and remembered in the browser.
- Rate limits: 10 calls per IP per minute and 200 per day (see the env table). Cache hits and local answers do not count.
- Validation: every Gemini answer is checked with zod. Amounts are parsed from text into integer paise (no floats), totals above Rs 5 lakh are rejected, future or invalid dates are dropped, receipt line items are kept only if they add up to the total.
- The key is read from `process.env.GEMINI_API_KEY` on the server only. It is sent as the `x-goog-api-key` header and never logged or returned. Tests mock `fetch` and stub the env, so they never call Gemini.

## Layout

- `src/lib/core`: paise-exact money, dates, splits, UPI and WhatsApp links, CSV. Pure and unit tested.
- `docs/PLAN.md`: product plan, data model, module map, build order.
