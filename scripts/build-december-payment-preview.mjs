import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

// Build only static UI assets. Never run a schema tool, app server, or deployment command.
if (process.env.VERCEL_ENV === 'production') throw new Error('DECEMBER_PREVIEW_PRODUCTION_BUILD_DENIED');
const env = { ...process.env,
  DATABASE_URL: '', DRIZZLE_DATABASE_URL: '',
  COMMERCE_TEST_MODE: 'false', COMMERCE_LIVE_PAYMENT_ENABLED: 'false', COMMERCE_PRODUCTION_TEST_MODE: 'false',
  COMMERCE_PREVIEW_ACCOUNT_LINK_OUTBOX_MIGRATION: 'false', COMMERCE_PREVIEW_SUPPORT_TICKET_MIGRATION: 'false',
  COMMERCE_PREVIEW_TELEPHONE_COACHING_TEST_ENABLED: 'false', COMMERCE_PREVIEW_ORDER_METADATA_MIGRATION: 'false',
  HUSIM_DISABLE_EMAIL_DELIVERY: '1', HUSIM_E2E_LOCAL_STORAGE_DIR: '',
  TOSS_LIVE_CLIENT_KEY: '', TOSS_LIVE_SECRET_KEY: '', TOSS_TEST_CLIENT_KEY: '', TOSS_TEST_SECRET_KEY: '',
  RESEND_API_KEY: '', RESEND_FROM_EMAIL: '', EXPO_PUBLIC_API_BASE_URL: '', EXPO_NO_DOTENV: '1',
};
rmSync('dist', { recursive: true, force: true });
for (const [command, args] of [
  ['node', ['scripts/prepare-nativewind-cache.mjs']],
  ['pnpm', ['exec', 'expo', 'export', '--platform', 'web', '--output-dir', 'dist']],
]) {
  const result = spawnSync(command, args, { env, stdio: 'inherit' });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
