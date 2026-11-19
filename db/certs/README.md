# Supabase database CA

`supabase-prod-ca-2021.crt` is Supabase's public root CA, downloaded from
`https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt`
on 19 November 2026. It verifies TLS to the Supabase pooler; it is not a secret
and contains no project-specific values.

Use it with a verified connection:

```dotenv
DATABASE_SSL=true
DATABASE_SSL_CA=../../db/certs/supabase-prod-ca-2021.crt
```

The path is relative to `apps/api`, where the API, migration and seed scripts
run. In containers, mount the same certificate and point `DATABASE_SSL_CA` at
the mounted path (the production Compose file expects `/run/secrets/db-ca.pem`).
