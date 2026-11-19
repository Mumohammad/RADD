# Supabase

Linked project: `rxlpjvrprbbpmopngpbb` (`RADD`).

`db/migrations` remains the source of truth for local and self-hosted Postgres.
The files in `supabase/migrations` are the Supabase CLI copies used by
`supabase db push`; keep them in sync when adding a migration. The final
`data_api_lockdown` migration is Supabase-only and must stay last.

```bash
supabase link --project-ref rxlpjvrprbbpmopngpbb
supabase migration list --linked
supabase db push --linked
```

The app connects with its own database role, not the Supabase Auth/Data API
roles. Because Supabase's Data API grants `anon` and `authenticated` access to
new `public` tables by default, the lockdown migration enables RLS and revokes
those roles. Do not expose the application tables in the Data API.

For the API, set `DATABASE_URL` to the project's Supabase session-pooler
connection string, `DATABASE_SSL=true`, and the published CA:

```dotenv
DATABASE_URL=postgresql://postgres.<project-ref>:<password>@<region>.pooler.supabase.com:5432/postgres
DATABASE_SSL=true
DATABASE_SSL_CA=../../db/certs/supabase-prod-ca-2021.crt
```

Keep the password only in the git-ignored `.env`. The API and migration/seed
scripts verify the pooler certificate with the CA; do not disable certificate
verification to work around a TLS error. The API readiness probe understands
both `public.schema_migrations` (local runner) and
`supabase_migrations.schema_migrations` (Supabase CLI).

The `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` values
are for Supabase platform APIs (Auth/Storage/Data API). The secret key is
server-only and must never be bundled into a browser or mobile client. The
application database continues to use `DATABASE_URL`.
