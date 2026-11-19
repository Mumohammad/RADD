import { execFileSync } from 'node:child_process';
import { beforeAll } from 'vitest';
import { Client } from 'pg';

/**
 * Integration tests run against a real PostgreSQL with PostGIS.
 * Set DATABASE_URL (CI provides the service container).
 */
beforeAll(async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Integration tests require DATABASE_URL with PostGIS');
  process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? 'integration-test-secret-only';
  process.env.DEMO_WEBHOOK_SECRET =
    process.env.DEMO_WEBHOOK_SECRET ?? 'integration-demo-webhook-secret';
  process.env.OTP_ALLOWLIST = '';
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query('SELECT 1');
  await client.end();
  execFileSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts'], {
    stdio: 'inherit',
    env: process.env,
  });
}, 60_000);
