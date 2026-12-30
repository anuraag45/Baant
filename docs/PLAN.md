# Baant plan

## Niche and target user

Baant (बाँट, "to share") is shared money for Indian flatmates and friend groups who live or travel together.

The target user is 22 to 32 years old, in a metro such as Bengaluru, Pune or Delhi NCR, and shares a flat with 2 to 5 people or goes on trips with a friend group. Today they use a WhatsApp group, a Splitwise free plan with ads and limits, and UPI apps that know nothing about the group.

Why this niche: it is where three existing projects overlap most.

- Khata is a shared ledger for a few people.
- Hisaab has paise-exact split, settle, bill, UPI and WhatsApp logic that is already tested.
- FinAllytics has Gemini receipt and statement understanding.

Single-person budgeting, health scores, investment-style analytics and interest-bearing loans do not serve this user and are dropped.

Promise: log a shared expense in 3 taps, see exactly who owes whom, settle on UPI in one tap.

## Core loops

1. Quick add. Amount keypad first. Defaults: paid by me, split equally among the household, date today, category guessed locally from the note. Save is one tap. A Details sheet covers unequal split (shares or exact), payer, date and category.
2. Home, "Who owes whom". One big net balance ("You get Rs 2,340", "You owe Rs 800", "All settled"), a row per person, one-tap Settle (UPI deep link with amount prefilled, then mark as settled) and one-tap Nudge (polite WhatsApp message, English with a Hinglish option).
3. Recurring household bills: rent, wifi, electricity, maid, milk, gas cylinder. Auto-split on the due date with day-anchor clamping (31st becomes Feb 28). A "Due soon" strip on Home. Rent supports unequal shares.
4. Paste-anything AI. Paste a WhatsApp message or UPI SMS, or upload a receipt photo, and get draft expenses to confirm in one tap. Local rules parse first. Gemini is called only when local confidence is low or an image is given.
5. Month recap. A plain-language summary computed locally ("Rent and food were 71% of Rs 48,200"). Gemini can optionally rewrite it in friendlier prose, cached per month.
6. Sharing. An invite link gives each flatmate the same ledger through optional server sync. Everything works offline without a server.

Also: friend IOU as a 2-person household (interest-free, partial repayments), CSV export that is safe against formula injection, JSON backup and restore, and statement CSV import to bulk-add shared expenses.

## Data model

Money is integer paise everywhere. Dates are local YYYY-MM-DD strings.

- Household: id, name, createdAt, currency `INR`.
- Member: id, householdId, name, upiId?, phone?, isMe (local only).
- Expense: id, householdId, date, note, amountPaise, paidBy, shares[{memberId, paise}], categoryId, source (`manual`, `ai`, `import`, `recurring`), recurringId?, createdAt, updatedAt, deletedAt?.
- Settlement: id, householdId, from, to, paise, date, method (`upi`, `cash`, `other`), deletedAt?.
- Recurring: id, householdId, name, amountPaise, anchorDay, nextDue, interval (`monthly`, `yearly`), paidBy, split {mode `equal`, `shares` or `exact`, weights or paise}, categoryId.
- Categories: rent, groceries, food, utilities, internet, househelp, travel, fun, other.

Sync is append-only per-entity records with id and updatedAt, plus tombstones. Merge is per-id last writer wins by updatedAt, with ties broken by id. `mergeLedgers(a, b)` is pure and tested for commutativity and idempotence.

Server persistence uses BigInt paise columns in a Prisma PostgreSQL schema, with a JSON file adapter in `.data/` when `DATABASE_URL` is unset. The server stores a record set per household. Invite tokens are random 128-bit values stored hashed. There are no accounts. Identity is the member chosen on join, with a device token in localStorage.

## Module map

| Path | Ported from |
| --- | --- |
| `src/lib/core/{money,dates,splits,loans,links,csv}.ts` | Hisaab `money`, `dates`, `splits`, `finance`, reformatted with the same behavior and tests ported |
| `src/lib/core/statementImport.ts` | Hisaab `statementImport`, adapted to the Expense model |
| `src/lib/ledger/*` (model, store, selectors, recurring, merge) | Hisaab `model`, `store`, `selectors` (versioned local store, unreadable-data preservation) plus the Khata shared-ledger idea |
| `src/lib/categorize.ts` | FinAllytics `ml-categorizer`, rewritten with Indian vocabulary (Swiggy, Zomato, Blinkit, Zepto, BigBasket, Ola, Uber, Rapido, IRCTC, Jio, Airtel, BESCOM) |
| `src/lib/ai/*` (local parser, Gemini client, cache, quota guard) | FinAllytics receipt scan and recap idea, rewritten with REST fetch and structured JSON output |
| `src/lib/server/*` (Prisma schema, file adapter, invite tokens) | Khata server and PostgreSQL idea, redone as Next route handlers |
| UI | New: Tailwind, Radix primitives where needed, lucide-react icons |

## UX principles

- Mobile first, thumb zone. Bottom tab bar (Home, Add as a center button, Bills, Activity). Content column up to 480px wide on desktop. 44px minimum touch targets.
- Fastest path first. Add opens a numeric keypad with a Rs prefix and shows the per-person share live, using largest-remainder allocation so paise always sum.
- Forgiving. Destructive actions use a 6 second Undo toast instead of confirm dialogs. Any expense can be edited. Deleted items stay in a 30-day "Recently deleted" list. Drafts survive a reload.
- Money display. Indian grouping, Rs symbol, lakh and crore compact on big tiles. Color is never the only signal: icons and words ("owes you", "you owe").
- Empty states teach. First run is a 3-step setup (name the household, add flatmates, add the first expense) with a demo-data toggle. Each empty list has one primary action.
- Loading and errors. Skeletons rather than spinners, optimistic local writes, an offline banner. AI failures say "Couldn't read that, enter manually" and prefill whatever was parsed. A quota hit shows a friendly message and the local parser still works.
- Accessibility. Semantic landmarks, labelled inputs, focus rings, aria-live on toasts and the share preview, reduced motion respected, AA contrast in light and dark, no hover-only actions, text scales to 200%.
- Copy is short and human: "You owe Riya Rs 300", not "Net payable".
- Performance. Target under 150 KB first-load JS on Home. No charting library on Home.

## Build order

1. Scaffold and money core: Next.js, TypeScript strict, Tailwind, Vitest, ported and tested core logic, this plan.
2. Ledger: model, versioned local store, selectors, recurring bills, merge, categorizer, statement import.
3. App UI: Home, quick add, settle and nudge, bills, activity, first-run setup, undo, PWA shell.
4. AI: local parser, Gemini client with cache and quota guard, receipt upload, month recap.
5. Sharing and polish: server adapters, invite links, sync, export and backup, accessibility and performance pass.

## Dropped

Personal budgets, account balances and net worth, financial health score, spending-behavior charts, personalized recommendations, Clerk, Arcjet, Resend emails, Inngest, US merchants and dollar vocabulary, and interest-bearing loans in the UI. The loan interest math is ported and tested, but only the interest-free IOU is shown.

## V2 audit

Read in full before choosing: HomeScreen, PeopleRows, SettleSheet, ActivityScreen, ExpenseComposer, SettingsScreen, selectors, splits, merge, sync, prefs, messages and export.

What already existed:

- Edit expense: Activity, tap a row, Edit opens the full composer.
- Uneven splits: composer Details has equal, shares (weights) and exact amounts. Percentages are shares with weights that add to 100, so no separate mode.
- Backup and restore (JSON) and CSV export in Settings. CSV is formula-injection safe. Restore is tested.
- Hinglish: nudge message only.
- Settlements appear in Activity with delete and Undo, but with no dedicated view.
- Settle-up suggestion: `simplifyTransfers` is greedy in listed order, not used on Home.

Selected and shipped:

| Extra | Why |
| --- | --- |
| Minimal-transfer settle-up (`src/lib/core/simplify.ts`) | Flats of 4 to 6 people end up with chains of payments. "Settle everything in N payments" saves real UPI taps. Exact search by zero-sum subsets for small groups, greedy fallback for large ones, property tested. |
| Payments history with person filter and undo | After a month of settling, people ask "did Riya pay me back?". Activity buried payments among expenses. |
| Per-person summary page | Tap a person to see what they paid, what they owe, share by category. Ends WhatsApp arguments. |
| Sync conflict note | Last writer wins can silently drop a flatmate's edit. A gentle note and a local log make that visible. Local only, so no server model or migration is needed. |
| Hinglish labels toggle | The niche reads Hinglish. A small message catalog covers Home and the tab bar, switched with the existing Settings language choice. |

Skipped:

| Extra | Why |
| --- | --- |
| Percentage split UI | Shares mode already does it, extra mode would add UI without new ability. |
| Multiple groups and switcher | Join, sync and device identity assume one shared household per phone. Doing it right is a project of its own. Friend IOUs already cover the second ledger most people want. |
| Trip mode with end date | Needs a new synced field on households, so a migration plus repo contract work, for a nice-to-have. Revisit with multiple groups. |
| Export polish | Already reachable and tested enough for the flat. No change. |

## Known limits

- Settle-up is exact (fewest payments) for up to 16 people with a balance. Larger groups fall back to a greedy plan. Payments are suggestions: a person can still settle one on one.
- The conflict note cannot say who changed a record, because records carry no author. It is stored on the phone only.
- Hinglish covers Home, the tab bar and nudges. Other screens stay in English.
- Sync is last writer wins per record, decided by each phone's clock. Two people editing the same expense offline keep only the later edit, and a phone with a badly wrong clock can win or lose unfairly.
- No accounts, so a lost device token means rejoining through a fresh invite link. A person who already joined cannot be claimed again, so the old entry stays "Already joined" and the person joins as a new name.
- Soft-deleted records are purged from a phone after 30 days. A phone that was offline longer than that and still holds the live copy can bring a deleted expense back.
- Web push is optional (VAPID keys and a daily cron). Without it flatmates see changes when they open the app, return to it, or the 30 second refresh runs. The daily cron means reminders are at most once a day.
- A UPI link opens the payment app but cannot confirm that the payment happened. Settling is always a manual "Mark as settled".
- Gemini free tier is rate limited. Local parsing covers the common cases, and image reading needs the API.
- Amounts are INR only.
- Production storage is PostgreSQL. The file adapter is for one server process (a laptop, a VPS) and logs a warning in production. It is refused on serverless hosts (Vercel, Netlify, AWS Lambda) unless `ALLOW_FILE_STORE=1`, where sharing answers "Sharing needs a database on this server" and the app stays local.
- Invite and sync endpoints have a small in-memory rate limit per IP (30 unauthenticated calls a minute), which is per process, not shared across instances.
- Joining replaces the group household that is on that phone. The join page warns first and friend IOUs are kept.
- The Prisma adapter runs the shared repo contract suite on a real PostgreSQL (embedded-postgres, `npm run test:pg`), including 8 concurrent claims of one member (unique (householdId, memberId) maps to member_taken) and 6 concurrent redeems of a single-use invite. The sync smoke passes against `next start` on PostgreSQL (`npm run smoke:pg`). Neon and Supabase poolers are documented but not exercised here.
- Pushes are rejected when a timestamp is more than 5 minutes ahead of the server clock (`clock_skew`) or names a person who is not a member (`bad_reference`). Skew inside 5 minutes is still decided by phone clocks.
- Rate limit keys ignore `X-Forwarded-For` unless `TRUST_PROXY` is set. Without it all callers share one bucket. Authenticated sync and invite calls are limited to 120 a minute per device.
- Trust model: a household is a trusted group. The server enforces own-person move invites and two member-removal rules (not your own person, not the last person) and leaves the settled-up check to the app, since a server check could lock out a phone with a stale view. See DEPLOY.md, "Who can do what in a household". Push endpoints are deliberately not scoped to a household (the column is unique and the URL is a secret).
- Device tokens expire after 90 days without use (the expiry slides forward when a phone syncs, written at most once an hour). An expired token gets `401 device_expired`, a revoked one `401 unauthorized`, and the app shows "Sign in again with a new invite". An expired phone no longer holds its person, so that normal invite lets the owner join as the same person again (the old phone row is replaced). If every phone in a household has expired, nobody can mint an invite, and the data stays on the phones and the server Any member's phone can list the household's phones (`GET /api/devices`) and sign out one other phone (`POST /api/devices/remove`). "Stop sharing" calls `POST /api/devices/leave` (skipped if the phone is offline, in which case the token stays valid on the server). A person is removed by a tombstone on their member record, only when their balance is zero; the server then signs out their phones. A one-time "move to a new phone" invite (`POST /api/invites` with `moveMemberId`) lets the person claim their own member again and signs the old phone out when it is used. The file adapter rereads the whole database per request and is meant for a handful of households.

## Status

Done:

- Phase 1, scaffold and money core: Next.js 15, strict TypeScript, Tailwind, Vitest, ported Hisaab money logic with tests.
- Phase 2, ledger: model, versioned local store with unreadable-data backup, selectors, recurring bills with catch-up, merge with tombstones, Indian categorizer, statement import logic.
- Phase 3, app UI: onboarding with sample data, Home, quick add keypad, settle on UPI and WhatsApp nudge, bills, activity with undo and recently deleted, recap, settings, backup and restore, CSV export, PWA.
- Phase 4, AI: local parser first, Gemini REST client with cache, rate limits and input caps, receipt scan, friendlier recap, graceful fallbacks.
- Phase 5, sharing: Prisma schema (BigInt paise) and PostgreSQL repo, file repo in `.data/` as the default, hashed 128-bit invite and device tokens with 7 day expiry and single or multi use, create, invite, peek, redeem and sync API routes with zod validation and size limits, sync engine with a persistent offline queue, status chip (Synced, Syncing, Offline, Sync error with Retry), "Share with flatmates" and WhatsApp invite in Settings, join page with member picker, two- and three-phone convergence tests against the file repo, and a two-client smoke script. Hardening after review: future-timestamp and unknown-member rejection, proxy-aware rate limit keys, per-device limits, leave endpoint, unique claim constraint, hostile input tests.
- v2 hosting: initial Prisma migration, real PostgreSQL runs of the repo contract and the sync smoke, a fix so a redeem that loses a single-use invite no longer leaves a stray member, `GET /api/health`, the serverless file-store guard, `vercel-build` with migrations over `DIRECT_URL`, and `docs/DEPLOY.md`.

- v2 extras: minimal-transfer settle-up, payments filter, per-person summary page, sync conflict note and Hinglish labels (see V2 audit).

- v2 management and import: statement import screen (paste or file, preview, confirm, Undo for the whole batch, re-import adds nothing twice), delete by button or swipe with Undo, member removal when the balance is zero, phone list with sign out and move to a new phone, device token expiry, optional web push with a daily reminder cron.
- v2 integration pass: all migrations applied on a fresh real PostgreSQL, `npm run test:pg` and `npm run smoke:pg` pass, and `npm run smoke:ui` drives the main flows in Chromium at 390x844 on a production build with no console errors and no horizontal overflow.

## Not done or only partly done

- Multiple groups and trip mode were skipped on purpose (see V2 audit).
- No real push delivery was tested. Tests use a fake push service. The headless browser showed notifications as blocked, which is a real state but not a successful subscription.
- No real Vercel, Neon or Supabase deploy was made. DEPLOY.md follows the configuration and the local PostgreSQL run.
- A reminder that fails to send is retried by the next cron run, but a household with very many bills and phones could still hit the host's function time limit, and every overdue bill is eligible, so a newly subscribed phone hears about long-overdue bills.
- Sync-triggered push runs after the reply through Next's `after`. It was tested with an injected deferral, not on a real serverless host.
- Undo restores the local copy. After a delete has synced, a flatmate's concurrent edit can still win under last writer wins, and a phone offline for over 30 days can resurrect a deleted record.
- Swipe to delete was exercised with synthetic touch events in Chromium, not on real iOS or Android hardware.
- The UI smoke covers one viewport and one browser engine. It does not run in CI.
- Hinglish covers Home, the tab bar and nudges only.
