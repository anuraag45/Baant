# Deploying Baant

Baant is a Next.js app. The phone keeps each household locally and works offline. The server is only needed for sharing (invite links and sync) and for Gemini reading. Production sharing should use PostgreSQL.

## Pick a setup

| Setup | Storage | Notes |
| --- | --- | --- |
| Vercel (recommended) + Neon or Supabase | PostgreSQL | Serverless. `DATABASE_URL` is required for sharing. |
| A VPS or your own machine, one process | PostgreSQL, or the file store | The file store (`.data/ledger.json`) works for a few households on a persistent disk. The server logs a warning at start. |
| Vercel, Netlify or AWS Lambda without a database | none | Sharing is refused with "Sharing needs a database on this server" and the app stays fully local. `/api/health` answers 503. |

The server picks storage at start: `DATABASE_URL` set means PostgreSQL through Prisma, otherwise the file store. On serverless hosts (`VERCEL`, `NETLIFY` or `AWS_LAMBDA_FUNCTION_NAME` set) the file store is refused, because the disk is read-only or thrown away between requests. `ALLOW_FILE_STORE=1` overrides this. Only use it on a host where you know the disk persists.

## Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | For sharing in production | PostgreSQL URL used by the running app. On serverless use the pooled URL (see below). |
| `DIRECT_URL` | If `DATABASE_URL` is pooled | Direct (unpooled) URL. Used only by `scripts/migrate-deploy.mjs` to apply migrations. |
| `APP_ORIGIN` | Yes | Public origin for invite links, for example `https://baant.example`. |
| `TRUST_PROXY` | On Vercel or behind a proxy | Number of proxies in front of the app. `1` on Vercel or behind nginx. Rate limits use the client address the last trusted proxy added. |
| `GEMINI_API_KEY` | No | Server-only key for paste-anything, receipts and friendlier recap. Without it the local parser still works. |
| `GEMINI_MODEL` | No | Default `gemini-3.5-flash-lite`. |
| `AI_RATE_PER_MIN` | No | Gemini calls per IP per minute. Default 10. |
| `AI_DAILY_LIMIT` | No | Gemini calls per day across the server. Default 200. |
| `AI_CACHE_FILE` | No | AI answer cache path. Default `.data/ai-cache.json`. Use `off` on serverless. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | For notifications | Web push keys. Without all three, notifications are off and Settings says so. See "Notifications and reminders". |
| `CRON_SECRET` | For reminders | Protects `GET /api/cron/reminders`. With no value the endpoint refuses every call. |
| `DATA_DIR` | No | Folder for the file store. Default `.data/`. |
| `ALLOW_FILE_STORE` | No | `1` lets the file store run on a serverless host. Leave unset. |

Never commit real values. `.env.example` holds placeholders only, and `.env.local` is git-ignored.

## Vercel with Neon or Supabase

1. Create a PostgreSQL database.
   - Neon: copy the pooled connection string (host contains `-pooler`) and the direct one.
   - Supabase: copy the transaction pooler string (port 6543) and the direct or session string (port 5432).
2. In Vercel, Project Settings, Environment Variables, add:
   - `DATABASE_URL` = pooled URL with `?pgbouncer=true&connection_limit=1` appended (use `&` if it already has a `?`). `pgbouncer=true` turns off prepared statements, which transaction pooling does not support. `connection_limit=1` keeps each function instance to one connection.
   - `DIRECT_URL` = direct URL.
   - `APP_ORIGIN` = your production URL, `TRUST_PROXY` = `1`, `AI_CACHE_FILE` = `off`, and the Gemini variables if you use them.
3. Build. `package.json` has a `vercel-build` script, which Vercel runs instead of `build`:

   ```bash
   prisma generate && node scripts/migrate-deploy.mjs && next build
   ```

   `migrate-deploy.mjs` applies the committed migrations in `prisma/migrations` over `DIRECT_URL` (or `DATABASE_URL` if there is no `DIRECT_URL`) and skips when neither is set. Migrations only add things, so running them on every deploy is safe.
4. Deploy, then check health (next section).

Preview deployments share the production database unless you give the Preview environment its own `DATABASE_URL` and `DIRECT_URL`. Give previews a separate database or branch (Neon branches work well).

## VPS or your own machine

```bash
npm ci
export DATABASE_URL=postgresql://user:pass@host:5432/baant   # or leave unset for the file store
npm run db:migrate          # prisma migrate deploy
npm run build
npm start                   # PORT=3000 by default
```

Run one process when using the file store, keep `.data/` on a persistent disk and back it up. With PostgreSQL you can run several processes.

## Notifications and reminders

Baant can send web push to flatmates' phones: a new expense, a payment to or from you, a bill due within 2 days, and money you have owed for 7 or more days. Notification text never includes rupee amounts unless the person turns on "Show amounts" in Settings. Everything is optional. With no VAPID keys the app works as before and Settings explains that notifications are off.

1. Generate a VAPID key pair on your machine. The script appends it to `.env.local` and prints only the public key:

   ```bash
   npm run vapid -- mailto:you@example.com
   ```

2. For production, copy the three values from `.env.local` into your host's environment settings (Vercel: Project Settings, Environment Variables). Never commit them and never paste the private key into chat or issues:
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` (a `mailto:` or `https://` contact)

   Changing the keys later invalidates every existing subscription. People then turn notifications off and on again in Settings.
3. Add `CRON_SECRET`, any long random string, for example the output of `openssl rand -hex 32`.

### Vercel Cron

`vercel.json` schedules one call a day to `GET /api/cron/reminders` at 02:30 UTC, which is 08:00 in India:

```json
{ "crons": [{ "path": "/api/cron/reminders", "schedule": "30 2 * * *" }] }
```

When `CRON_SECRET` is set in the project, Vercel sends `Authorization: Bearer <CRON_SECRET>` on each cron call. The endpoint answers 401 for a missing or wrong secret, and also when `CRON_SECRET` is not set on the server. Cron only runs on production deployments. The Hobby plan allows one run a day, which is what this schedule uses.

Each reminder is recorded in the database before it is sent, so it goes out once per window: a bill once per due date per phone, and the "you owe" nudge at most once a week per phone. Running the job twice, or two overlapping runs, does not send duplicates. If a send fails (a 5xx or a timeout from the push service), the record is released and the next run tries that reminder again. A phone whose push service says it is gone, or whose stored keys can never be used, is removed instead.

Phones whose subscription the push service reports as gone (HTTP 404 or 410) are removed automatically.

To run the job by hand or from another scheduler (a VPS crontab, GitHub Actions):

```bash
curl -s -H "Authorization: Bearer $CRON_SECRET" https://your-app/api/cron/reminders
```

The answer is `{"ok":true,"data":{"households":1,"sent":2,"pruned":0,"skipped":0,"failed":0}}`.

### iPhone

Web push on iPhone only works for an app added to the Home Screen (Share, then Add to Home Screen). Settings tells people this when it detects Safari in a normal tab.

### Who can do what in a household (trust model)

A household is a trusted group of flatmates. Any signed-in phone can read and write every record, list the household's phones and sign out another phone. Baant does not have accounts or roles. The server holds the rules that are cheap and safe to hold, and the rest stays in the app:

- A phone can create a "move to a new phone" invite only for its own person (403 `forbidden` otherwise). To get a lost phone's owner back in, sign that phone out in the devices list and let them join with a normal invite.
- A sync that removes the pushing phone's own person, or that would leave the household with nobody, is refused with 403 `forbidden`, and none of its records are applied.
- Removing someone else is allowed from any phone. The "settled up" and "not part of a bill" checks run only in the app, because a server check against a phone with a stale view could block that phone's sync for good. If a flatmate adds an expense offline that includes someone who was removed in the meantime, Home keeps listing that person with a balance so it can be settled.
- A phone whose token expired (90 days unused) no longer holds its person: a normal invite shows the person as free and replaces the old phone.
- A browser push endpoint belongs to one phone. Registering it again, even from another household, moves it, because the endpoint is unique and the same browser joining another household is the usual cause. The endpoint URL is the push service's secret, so another household cannot guess it.

If you cannot trust everyone who has an invite link, do not share the link.

## Health check

`GET /api/health` answers without authentication and never includes URLs, hosts or error text.

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{"ok":true,"store":"postgres","storage":"up"}` | Storage answered (`SELECT 1` on PostgreSQL, a write check on the file store). |
| 503 | `{"ok":false,"store":"postgres","storage":"down"}` | Database unreachable or wrong credentials. |
| 503 | `{"ok":false,"store":"file","storage":"unavailable"}` | No database on a serverless host. |

Point your uptime monitor at it. After a deploy, `curl -s https://your-app/api/health` should show `"store":"postgres"`.

## Rollback

- App code: in Vercel, Deployments, pick the last good deployment and choose Promote (or Instant Rollback). On a VPS, check out the previous commit, `npm run build` and restart.
- Database: migrations are not rolled back automatically. Baant migrations only add tables or columns, so an older build keeps working on a newer schema. If a migration itself fails, `prisma migrate deploy` stops and the build fails, so the old deployment keeps serving. Fix the migration, then mark it with `npx prisma migrate resolve --rolled-back <name>` before deploying again.
- Data: take a backup before risky changes (`pg_dump`, or a Neon branch or Supabase backup). Phones keep their own full copy of each household and push it again when they next sync, so a server restore loses at most what phones have not yet pushed.

## Trying it locally on real PostgreSQL

No Docker or system install needed. `embedded-postgres` (a dev dependency) downloads real PostgreSQL binaries.

```bash
npm run db:local     # starts PostgreSQL in .data/pg and prints a DATABASE_URL for .env.local
npm run db:migrate   # in another terminal, with that DATABASE_URL set
npm run test:pg      # throwaway database: migrations, then the full repo contract suite on PrismaRepo
npm run build && npm run smoke:pg   # throwaway database, next start, /api/health and the two-client sync smoke
```

PostgreSQL refuses to run as root. When the scripts run as root (some containers), the database process drops to uid 1000 (`PG_RUN_AS_UID` to change it) with `setpriv` and uses TCP only. `PG_PORT` picks a fixed port, `PG_VERBOSE=1` prints server logs.

## What was and was not tested

- Tested: all migrations on a fresh embedded PostgreSQL, the repo contract suite (`npm run test:pg`), `next start` on PostgreSQL with the two-client sync smoke (`npm run smoke:pg`), and a Chromium run at 390x844 on a production build (`npm run smoke:ui`, file store).
- Not tested: a real Vercel, Neon or Supabase deployment, pooled connection strings, the Vercel cron trigger, and push delivery to a real phone. Treat the first deploy as the test: check `/api/health`, then share a household from two phones.
