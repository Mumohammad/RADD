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

For the API, set `DATABASE_URL` to the project's Supabase connection string and
`DATABASE_SSL=true`. Use the session/direct connection for migrations; the
transaction pooler is suitable for the running API.
