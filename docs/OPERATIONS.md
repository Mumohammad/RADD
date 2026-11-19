# Operations runbook

This runbook covers deployment of the current codebase. It is deliberately explicit about what is **not** production-ready: the repository has no licensed payment adapter and no real SMS gateway. The API refuses to start with either demo implementation, so a green container build does not mean the service can take live bookings.

## Go-live blockers that code cannot resolve

| Blocker               | Current state                                                 | Required before launch                                                                                       |
| --------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Payment provider      | `PAYMENT_PROVIDER` accepts only `demo`; production rejects it | Signed contract, merchant account, hosted-checkout adapter, webhook verification, refund API, reconciliation |
| SMS / OTP delivery    | Log adapter only; production rejects `OTP_LOG_ADAPTER=true`   | Saudi-approved SMS sender, gateway adapter, delivery receipts, per-phone budget alerts                       |
| Database              | PostgreSQL + PostGIS required                                 | Managed or hardened Postgres with TLS, PITR backups, restricted network access                               |
| Object storage        | S3 upload/scan/signed-URL code exists, no managed bucket      | Private bucket, KMS/SSE, lifecycle policy, ClamAV service, credentials, restore test                         |
| Notification delivery | Worker + signed gateway contract exist; no gateway/provider   | Implement signed gateway, contract SMS/FCM provider, delivery receipts, dead-letter runbook                  |
| Legal / tax           | Policy placeholders and seeded sample data only               | PDPL review, terms/privacy approval, VAT/ZATCA decision, retention schedule                                  |
| Hosting / on-call     | No provider chosen                                            | DNS, TLS, monitoring, paging rotation, incident process                                                      |

Do not weaken the fail-closed checks in `apps/api/src/config.ts` to make a demo deployment start in production.

## Prerequisites

- Linux host with Docker Engine 26+ and the Compose plugin.
- Three DNS records pointing at the host: `API_DOMAIN`, `ADMIN_DOMAIN`, `STAFF_DOMAIN`.
- Ports 80 and 443 reachable for ACME certificate issuance.
- A PostgreSQL 16 database with PostGIS and TLS. The connection must use a certificate the API can verify.
- A private S3-compatible bucket with server-side encryption, an access key restricted to that bucket, and a reachable ClamAV `clamd` service.
- A signed HTTPS notification gateway (internal or provider-owned) that implements idempotency and SMS/FCM delivery.
- An external secret manager or protected host file for `.env.production`; never commit it.

## First deployment

1. Create the database and a least-privilege application role. Store the CA certificate at `secrets/db-ca.pem`.
2. Copy the template and fill every value:

   ```bash
   cp .env.production.example .env.production
   chmod 600 .env.production secrets/db-ca.pem
   openssl rand -base64 48   # JWT_ACCESS_SECRET
   openssl rand -hex 32      # METRICS_TOKEN
   openssl rand -hex 32      # NOTIFICATION_GATEWAY_SECRET
   ```

3. Set `DATABASE_URL` with a URL-encoded password, `DATABASE_SSL=true`, and `DATABASE_SSL_CA=/run/secrets/db-ca.pem`.
4. Keep `ENABLE_API_DOCS=false`, `METRICS_ENABLED=true`, and a unique `METRICS_TOKEN` shared only with the scraper and worker. Configure `S3_ENDPOINT` with HTTPS, `S3_SSE=AES256` or `aws:kms`, `MALWARE_SCAN_REQUIRED=true`, and the ClamAV host. Configure `NOTIFICATION_PUSH_ADAPTER=http`, `NOTIFICATION_GATEWAY_URL` over HTTPS, and the same 32+ character `NOTIFICATION_GATEWAY_SECRET` in the worker and gateway.
5. Run migrations against the production database from a trusted machine or one-off container:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm \
     -e MIGRATIONS_DIR=/app/db/migrations api node dist/src/db/migrate.js
   ```

   Take a backup immediately before every migration. Never run the SAMPLE seed in production.

6. Create the first administrator through a controlled process. Do not reuse the sample password, email, or TOTP secret. Require TOTP for all administrative roles.
7. Build and start the stack:

   ```bash
   docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
   docker compose --env-file .env.production -f docker-compose.prod.yml ps
   ```

8. Check health and metrics:

   ```bash
   curl -fsS https://$API_DOMAIN/api/v1/health/live
   curl -fsS https://$API_DOMAIN/api/v1/health/ready
   curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" https://$API_DOMAIN/api/v1/metrics | head
   # From inside the private network / host:
   curl -fsS http://127.0.0.1:4100/health/live
   curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4100/metrics | head
   ```

   `/health/ready` returns 503 if the database is unreachable or migrations are missing. The worker metrics port must never be published through Caddy.

9. Confirm the admin and staff consoles load over HTTPS and that the browser receives HSTS, CSP, and `X-Content-Type-Options` headers.

## Expected startup failure before adapters exist

With the template unchanged, the API exits with an explicit configuration error. That is intentional:

- `The demo payment adapter cannot load in production`
- `OTP_LOG_ADAPTER cannot be enabled in production`

Replace the adapter code and update `PAYMENT_PROVIDER` / OTP delivery before expecting the API container to stay up. The worker uses its own config loader and can start once the database and notification gateway are configured; it does not bypass the API's payment refusal. The web consoles will still serve their login pages, but no session can be created without OTP or admin credentials.

## Release and rollback

- Images are built in CI for every pull request but are not pushed. Tag and push only after review.
- Deploy immutable image tags, not `latest`. Record the tag and migration names in the change log.
- Migrations are forward-only. Application rollback must use a build compatible with the current schema; do not roll back a migration in place without a tested down-path.
- Keep the previous image tag available for a fast rollback:

  ```bash
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --no-build
  ```

  Set the previous image tag in the compose override before running the command.

## Backups and retention

- Enable automated daily full backups plus point-in-time recovery on the managed database.
- Encrypt backups at rest and restrict restore access to named operators.
- Enable object versioning (or managed replication) for the photo bucket and document the restore path for accidental deletion. Do not treat S3Mock as durable storage.
- Test a database restore and a sample object restore into an isolated environment at least quarterly; a backup that has never been restored is unverified.
- Retain financial records according to the approved Saudi retention policy. Do not shorten retention to fit storage limits.

## Monitoring and alerts

Minimum production signals:

- API `/health/ready` failing for 2 minutes.
- 5xx rate above 1% over 5 minutes.
- p95 latency above 800 ms for booking creation.
- Payment callback failures, reconciliation mismatches, and refunds stuck in `processing`.
- OTP budget exhaustion and SMS delivery failures.
- Worker `buraidah_outbox_pending` growing, `buraidah_outbox_dead_letter` above zero, or `buraidah_notification_deliveries_total{result="failed"}` rising.
- Postgres connection saturation, replication lag, backup failures, and object-storage errors/4xx spikes.
- TLS certificate expiry under 21 days.

Metrics are exposed only with `Authorization: Bearer $METRICS_TOKEN`. Scrape the API through the proxy and the worker on its private port; do not publish either `/metrics` endpoint publicly. API metrics use matched route templates, never raw URLs, to keep label cardinality bounded.

## Security operations

- Rotate `JWT_ACCESS_SECRET`, `METRICS_TOKEN`, database credentials, and payment/SMS credentials on a documented schedule and after any suspected exposure.
- JWT rotation invalidates all access tokens; users must sign in again. Plan a maintenance window.
- Review the append-only audit log for role changes, refunds, manual status overrides, and settings changes.
- Sessions are stored in browser `sessionStorage`, refreshed before expiry, and revoked through `/auth/logout`. Closing the tab ends the local session.
- Admin access requires password + TOTP. Keep TOTP secrets in the approved authenticator and enforce step-up for financial actions.
- Never place real customer data, API keys, or production dumps in this repository.

## Incident response

1. Declare severity and an incident owner; open a timeline.
2. Contain: revoke exposed credentials, disable compromised accounts, and block abusive sources at the proxy.
3. Preserve evidence: export relevant audit rows, proxy logs, and database snapshots before remediation.
4. Recover from a verified backup or a known-good image; validate `/health/ready` and a real booking journey.
5. Notify according to the approved legal/PDPL process; do not make notification claims in code or documentation.
6. Write a post-incident review with concrete prevention work and owners.

## Dead-letter recovery

1. Inspect `outbox_events` where `status='failed'` and the matching `dead_letter_events` rows. Error text and event type are stored; notification payloads contain no raw phone numbers.
2. Fix the gateway or template issue and verify it with a staging event.
3. Requeue deliberately in a transaction: set the outbox row to `pending`, `available_at=now()`, and an appropriate `attempts` value. Never delete dead-letter evidence.
4. Confirm the customer notification row moves to `sent`; if a non-critical SMS preference suppressed it, no SMS row is sent by design.

## Known gaps

- No browser or load-test QA has been run against the production stack.
- Payment, SMS gateway, managed object storage/scanner, ZATCA, and PDPL work remains external.
- The Flutter app has not been built because the SDK is not installed on the development machine.
- The Next.js consoles rely on inline styles in the current design; CSP allows `'unsafe-inline'` for styles but not for scripts beyond Next.js bootstrap needs.
