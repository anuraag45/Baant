# Baant

Baant (बाँट, "to share") is shared money for Indian flatmates and friend groups. Log a shared expense in 3 taps, see exactly who owes whom, and settle on UPI in one tap.

## Features

- Quick add with equal, share-weighted or exact splits, edit any expense later.
- Home shows who owes whom, one-tap UPI settle and WhatsApp nudge, and "Settle everything in N payments" (the fewest payments for the whole flat).
- Tap a person for their summary: what they paid, their share by category, and the running balance with you.
- Activity filters by person, category and Payments, with Undo on deletes.
- Recurring bills, paste-anything and receipt parsing, statement import, month recap.
- A note in Activity when a flatmate's newer edit replaced one of yours.
- English or Hinglish labels (Settings, Language).
- JSON backup and restore, CSV export, optional sharing across phones.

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
| `TRUST_PROXY` | Optional. Number of reverse proxies in front of the app (1 on Vercel or behind nginx). When unset, `X-Forwarded-For` is ignored and all callers share one rate limit bucket. |
| `DATABASE_URL` | PostgreSQL URL, recommended in production. When empty, shared households are stored in `.data/ledger.json`. When set, Prisma is used instead. Use the pooled URL on serverless (see `docs/DEPLOY.md`). |
| `DIRECT_URL` | Optional. Direct (unpooled) URL used only to apply migrations when `DATABASE_URL` is pooled. |
| `DATA_DIR` | Optional. Folder for the file adapter. Defaults to `.data/` in the project. |
| `ALLOW_FILE_STORE` | Optional. `1` lets the file adapter run on a serverless host. Leave unset. |
| `APP_ORIGIN` | Optional. Public origin used to build invite links, for example `https://baant.example`. Defaults to the address the request came to. |

`.env.local` is git-ignored. Never commit it. `.env.example` holds placeholders only.

## Verify

```bash
npm run typecheck && npm run lint && npm test && npm run build
npm run test:pg      # repo contract suite on a real, throwaway PostgreSQL (embedded-postgres, no Docker)
npm run smoke:pg     # after a build: next start on that PostgreSQL, /api/health and the two-client sync smoke
npm run smoke:ui     # after a build: Chromium at 390x844 through the main flows; screenshots in .smoke/ (git-ignored)
```

`smoke:ui` uses Playwright (`npx playwright install chromium` once). It starts its own server on port 3931 (`UI_SMOKE_PORT`) with an empty data folder and no AI key, and fails on any console error, page error or horizontal overflow. It is not part of `npm test`.

## How sharing works

A household lives on your phone first and works fully offline. Sharing is optional and needs a Baant server only while you sync.

1. Open **Settings, Share with flatmates** and tap **Share this household**. You get an invite link and a **Send on WhatsApp** button. The link works for 7 days and for several people. **Invite flatmate** makes a fresh one later.
2. Each flatmate opens the link, picks who they are (or adds their name) and lands in the same ledger. A person can be claimed once. Joining replaces any group household already on that phone, after a warning. Friend IOUs stay private on each phone and are never sent.
3. Home shows a small status chip: **Synced**, **Syncing**, **Offline** with how many changes are waiting, or **Sync error** with **Retry**. Sync runs when you open the app, return to it, get back online, every 30 seconds while it is visible, and a moment after you save something.
4. Changes made offline stay on the phone and go up later. Records are merged per id, last writer wins by `updatedAt`, and deletes travel as tombstones, so phones that edited offline converge once they sync.

There are no accounts. Identity is the member you chose, tied to a device token kept in that browser. Invite and device tokens are random 128-bit values and the server stores only their SHA-256 hashes. Without a server (or when sharing is off) nothing changes: the app is fully local.

API (all JSON, no personal data is logged): `POST /api/households`, `POST /api/invites`, `POST /api/invites/peek`, `POST /api/invites/redeem`, `GET|POST /api/sync`, `GET /api/devices`, `POST /api/devices/remove` and `POST /api/devices/leave` with `Authorization: Bearer <device token>`. A push is rejected if a timestamp is more than 5 minutes ahead of the server clock or if it names a person who is not a member. Each device is limited to 120 calls a minute. Requests are limited to 1 MB and 500 records.

### Storage

| Situation | Storage |
| --- | --- |
| `DATABASE_URL` unset (default) | `.data/ledger.json`, written atomically (temp file and rename) behind an in-process lock. Git-ignored. |
| `DATABASE_URL` set | PostgreSQL through Prisma. Money columns are `BigInt` paise. |

```bash
npx prisma generate        # builds the client; needs no database (also runs on npm install)
npx prisma migrate dev     # local development: creates and applies a migration
npx prisma migrate deploy  # production: applies committed migrations
npx prisma db push         # quick start without migration files
```

`npm run db:generate`, `db:migrate:dev` and `db:migrate` run the same commands. The initial migration is committed in `prisma/migrations`. `npm run db:local` starts a real PostgreSQL in `.data/pg` (npm `embedded-postgres`) and prints a `DATABASE_URL` to use. Try the whole flow without a browser: start the app, then `node scripts/sync-smoke.mjs http://localhost:3000`.

`GET /api/health` reports `{"ok":true,"store":"postgres"|"file","storage":"up"}` (503 with `"storage":"down"` or `"unavailable"` otherwise), with no URLs or error text.

## Deploy

Full guide: [docs/DEPLOY.md](docs/DEPLOY.md) (Vercel with Neon or Supabase, env table, health check, rollback). In short:

- **Production uses PostgreSQL.** Set `DATABASE_URL`. On Vercel the `vercel-build` script runs `prisma generate`, applies migrations (over `DIRECT_URL` when set) and builds.
- **Serverless without a database.** The file adapter is refused on Vercel, Netlify and AWS Lambda (unless `ALLOW_FILE_STORE=1`). Sharing answers "Sharing needs a database on this server", `/api/health` answers 503 and the app stays fully local.
- **A VPS or your own machine.** `npm run build && npm start`. PostgreSQL is best. The file adapter still works for a few households on a persistent disk with one process, and logs a warning at start in production. Back up `.data/`.
- The in-memory AI cache and rate limits are per instance, which is fine for a household-sized app.

## Known limits

- Web push is optional and needs VAPID keys. Without it, others see your change when they open the app, return to it, or on the 30 second refresh.
- A UPI link opens the payment app but cannot confirm payment. You always tap **Mark as settled**.
- Free-tier Gemini is rate limited. Local parsing covers common messages, and receipt photos need the API.
- Last writer wins by each phone's clock, per record. If two people edit the same expense offline, the later edit is kept.
- A person can be claimed once. If someone loses their phone they rejoin under a new name through a fresh link.
- The Prisma repo runs the same contract suite as the file repo on a real PostgreSQL (`npm run test:pg`), including concurrent claims of one member and of a single-use invite. It has not been run against Neon or Supabase poolers in this build.
- Device tokens expire after 90 days without use. "Stop sharing on this phone" and "Erase everything" in Settings tell the server this phone left (`POST /api/devices/leave`, best effort: if the phone is offline the server keeps the token and member). Settings also lists the household's phones so you can sign one out or make a one-time "move to a new phone" link. Anyone who has the household's invite link before it expires (7 days) can join as a new member.
- The file adapter rereads `.data/ledger.json` on each request. It suits one household of a handful of people and a few phones, roughly tens of households. Use `DATABASE_URL` beyond that.
- INR only.

## Not done or only partly done

- **Multiple groups** and a group switcher. One shared household per phone. Friend IOUs cover a second ledger.
- **Trip mode** (an end date for a group). Skipped with multiple groups.
- **Push delivery is untested on a real device.** The payloads, subscriptions, cron job and de-duplication are covered by tests with a fake push service. No real push service, browser permission prompt or iPhone Home Screen install was exercised. In the headless browser smoke, notifications showed the "blocked" state.
- **No real Vercel, Neon or Supabase deploy** was made. Real PostgreSQL was tested locally with embedded-postgres. `docs/DEPLOY.md` is written from the configuration, not from a live deploy.
- **Undo and sync.** Undo restores your phone's copy. If the delete already synced and a flatmate edited the record in between, last writer wins decides the result. A phone offline for more than 30 days can bring a deleted expense back.
- **Sync conflicts** are last writer wins by phone clock. The conflict note cannot say who changed a record.
- **Swipe to delete** was checked with touch events in Chromium only, not on iOS Safari or a real Android phone. Mouse users get the Delete button.
- **Hinglish** covers Home, the tab bar and nudges. Other screens are English.
- **Two real browsers joining one household** end to end is covered by `scripts/sync-smoke.mjs` over HTTP, not by a UI test.
- INR only, no accounts, no percent split mode (shares with weights summing to 100 do the same job).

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
- `src/lib/ledger`: model, local store, selectors, recurring bills, merge, and the sync engine (`sync.ts`).
- `src/lib/server`: file and Prisma repos, tokens, request validation, API handlers.
- `prisma/schema.prisma` and `prisma/migrations`: PostgreSQL schema and migrations.
- `scripts`: `pg-dev.mjs` (local PostgreSQL), `pg-smoke.sh`, `sync-smoke.mjs`, `migrate-deploy.mjs`.
- `docs/DEPLOY.md`: hosting guide.
- `docs/PLAN.md`: product plan, data model, module map, build order, status of done and not done.
