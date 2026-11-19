import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { beforeAll } from 'vitest';
import { loadConfig } from '../src/config';

/**
 * Integration tests run against a real PostgreSQL with PostGIS.
 * Set DATABASE_URL (CI provides the service container).
 */
beforeAll(async () => {
  process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
  process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? 'integration-test-secret-only';
  process.env.DEMO_WEBHOOK_SECRET =
    process.env.DEMO_WEBHOOK_SECRET ?? 'integration-demo-webhook-secret';
  process.env.OTP_ALLOWLIST = '';
  const config = loadConfig();
  const client = new Client({
    connectionString: config.DATABASE_URL,
    ssl: config.DATABASE_SSL
      ? {
          rejectUnauthorized: true,
          ...(config.DATABASE_SSL_CA ? { ca: readFileSync(config.DATABASE_SSL_CA, 'utf8') } : {}),
        }
      : undefined,
  });
  await client.connect();
  await client.query('SELECT 1');
  await client.end();
  execFileSync(process.execPath, ['--import', 'tsx', 'src/db/migrate.ts'], {
    stdio: 'inherit',
    env: process.env,
  });
}, 60_000);
