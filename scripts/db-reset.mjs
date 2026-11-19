/**
 * Local-only reset helper. Refuses to run against a non-local database.
 * Usage: pnpm db:reset
 */
import pg from 'pg';

const url =
  process.env.DATABASE_URL ?? 'postgres://buraidah:buraidah_local_only@localhost:5432/buraidah';
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1'].includes(host)) {
  console.error('db:reset refuses to run against a non-local database host:', host);
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
await client.query(
  'CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pgcrypto;',
);
await client.end();
console.log('Local database reset. Run pnpm db:migrate && pnpm db:seed.');
