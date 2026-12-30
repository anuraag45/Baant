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
| `DATABASE_URL` | Optional PostgreSQL URL. When empty, shared households are stored as JSON files in `.data/`. |
| `APP_ORIGIN` | Public origin used to build invite links. |

`.env.local` is git-ignored. Never commit it. `.env.example` holds placeholders only.

## Verify

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

## How sharing works

A household lives on your phone first and works fully offline. To share it, create an invite link and send it to your flatmates. Each person opens the link, picks who they are, and sees the same ledger. Records are merged per id, last writer wins by `updatedAt`, so two phones that edit offline converge once they sync. There are no accounts: identity is the member you chose, remembered on that device.

## Gemini frugality

Local rules parse first (amounts, "split with", UPI SMS formats). Gemini is called only when local confidence is low or an image is given, and only on an explicit user action. Results are cached by a SHA-256 of the input, calls are rate limited, there is at most one retry, and any failure falls back to manual entry.

## Layout

- `src/lib/core`: paise-exact money, dates, splits, UPI and WhatsApp links, CSV. Pure and unit tested.
- `docs/PLAN.md`: product plan, data model, module map, build order.
