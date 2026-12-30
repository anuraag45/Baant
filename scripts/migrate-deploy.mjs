// Applies committed Prisma migrations during a production build (`npm run vercel-build`).
// - Uses DIRECT_URL when set. Pooled URLs (PgBouncer, Neon "-pooler", Supabase port 6543) cannot
//   take the advisory lock that `prisma migrate deploy` needs, so migrations go over the direct URL.
// - Without DATABASE_URL it does nothing: the app builds and runs with sharing off or on the file store.
// Never prints either URL.
import { spawnSync } from 'node:child_process';

const pooled = process.env.DATABASE_URL?.trim();
const direct = process.env.DIRECT_URL?.trim();

if (!pooled && !direct) {
  console.log('[migrate] DATABASE_URL is not set, skipping migrations.');
  process.exit(0);
}

console.log(`[migrate] Applying migrations over ${direct ? 'DIRECT_URL' : 'DATABASE_URL'}.`);
const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: direct || pooled },
});
process.exit(result.status ?? 1);
