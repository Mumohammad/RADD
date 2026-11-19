# Build status — Buraidah Home Services MVP

Last verified: 19 November 2026 (local Windows machine, Node 24, pnpm 10, Docker PostGIS and Docker Linux container builds).

**Verdict: the backend slice is implemented and verified end-to-end against real PostgreSQL + PostGIS. Both staff-facing web consoles build and typecheck. Production hardening now includes fail-closed configuration, security headers, authenticated metrics and HTTP request metrics, migration-aware readiness, private S3 photo upload with content inspection and malware scanning, a durable notification outbox worker with retries/dead-lettering, container images, a TLS Compose topology and an operations runbook. The Flutter customer app exists as source only and has never been compiled. The system is still not ready for real customers, real money, or production data** because the licensed payment adapter, real SMS/gateway delivery, managed object storage/scanner, and legal/tax decisions remain external.

## Verified checks

| Check                                      | Command                                    | Result                                                            |
| ------------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------- |
| Install                                    | `pnpm install`                             | pass                                                              |
| Typecheck (all workspaces)                 | `pnpm typecheck`                           | pass — 9/9 tasks                                                  |
| Lint                                       | `pnpm lint`                                | pass — 0 errors                                                   |
| Formatting                                 | `pnpm format:check`                        | pass                                                              |
| Build (API + packages + both web consoles) | `pnpm build`                               | pass — 6/6 tasks                                                  |
| Unit tests                                 | `pnpm test`                                | pass — **91 tests**: money 9, contracts 15, i18n 6, API 61        |
| Migrations + SAMPLE seed                   | `pnpm db:migrate`, `pnpm db:seed`          | migrations `0001`–`0004` applied to real PostGIS container        |
| Supabase schema + remote API smoke         | `supabase db push`, `pnpm db:seed`, HTTP   | pass — 5 migrations, 57 tables/57 RLS, OTP session, profile reads |
| HTTP + worker integration suite            | `pnpm test:integration`                    | pass — **15/15** against compiled server + seeded DB              |
| S3 upload/sign/delete smoke                | local S3Mock + `ObjectStorageService`      | pass — signed GET returned HTTP 200, exact object bytes           |
| Worker health + metrics                    | compiled `dist/src/worker/main.js`         | pass — `/health/live` 200, authenticated `/metrics` 200           |
| Route authorization audit                  | `pnpm --filter @buraidah/api check:routes` | 96 routes inspected, 0 failures                                   |
| OpenAPI freshness                          | `pnpm openapi:check`                       | pass — 84 paths                                                   |
| Production Compose topology                | `docker compose ... config`                | pass — API, worker, admin, staff, Caddy parsed                    |
| Container images                           | `docker build` for API/admin/staff         | pass — 3 Linux images built; API image rebuilt after worker work  |
| Worker container runtime                   | `docker run ... dist/src/worker/main.js`   | pass — read-only container `/health/live` returned 200            |
| Admin image runtime + headers              | `docker run` + `curl -I`                   | pass — 200, CSP/HSTS/nosniff/frame/referrer headers present       |     | API production refusal | `docker run` with production env | pass — refuses incomplete production dependencies |
| Flutter analyze/build                      | `flutter analyze`                          | **not run — Flutter SDK absent**                                  |

The integration suite is the strongest evidence. It exercises the compiled NestJS app over HTTP and covers: OTP login, catalog, address + PostGIS zone coverage, price hash, availability + hold, booking with idempotent replay and stale-price rejection, demo capture, receipt, forged webhook rejection (401), customer denied admin routes (403), step-up refund with self-approval blocked (409) then second approver success (200), and audit entries. It also runs the outbox worker against real PostgreSQL to verify one-time notification insertion/delivery, exponential retry with a recorded error, and dead-lettering after the final attempt.

## Implemented slices

### Platform and data

- pnpm + Turborepo modular monolith: `apps/api`, `apps/admin`, `apps/staff-web`, `packages/money`, `packages/contracts`, `packages/i18n`, `mobile/customer_app`.
- Explicit SQL migrations (`0001`–`0004`) with Kysely typings; PostgreSQL 16 + PostGIS.
- PostGIS zone containment; exclusion constraints prevent overlapping crew assignments and conflicting slot holds.
- Money is integer halalas end-to-end; lint bans `parseFloat`; unit-tested allocation and tax handling (marginal and inclusive taxes).
- UTC storage, Asia/Riyadh display helpers; Arabic default strings with English prepared.

### API

- NestJS REST API with OpenAPI/Swagger at `/api/v1/docs`, generated `docs/api/openapi.yaml` (84 paths).
- Roles customer/staff/dispatcher/finance/administrator; every protected route permission-guarded and audited by the route checker.
- OTP request/verify with attempt limits, resend cooldown, hourly budget and allowlist; access/refresh sessions; step-up tokens for sensitive actions.
- Catalog + pricing preview with server-calculated price hash; quotes are server-owned.
- Availability from working hours, lead time, capacity and existing holds; slot holds expire.
- Booking, quote, payment-intent and refund state machines shared with generated legality tests; idempotency keys on creation endpoints.
- Demo payment provider: signed HMAC-SHA256 webhook with timestamp tolerance, provider-hosted checkout URL, capture/refund bookkeeping, ledger entries, receipts/invoices as data (not tax-compliant documents).
- Refunds require step-up and a different approver; high-value refunds require administrator; demo completion local/test only.
- Append-only audit log and ledger enforced by database triggers; outbox rows enqueued for notifications.
- Photo upload is server-side multipart only: content-signature validation (JPEG/PNG/WebP), ClamAV INSTREAM scanning, server-generated object keys, private S3 storage with SSE, and short-lived signed GET URLs. Unclean or unscanned photos cannot satisfy job completion.
- Notification worker claims outbox rows with `FOR UPDATE SKIP LOCKED`, inserts idempotent notification rows, sends through a signed HTTPS gateway or a local-only log adapter, retries with capped exponential backoff, and dead-letters exhausted events. Worker health and Prometheus metrics are separate from the API.
- Demo adapter and SAMPLE seed refuse production; structured logs redact secrets, tokens, phone numbers and card fields.

### Production hardening (19 November 2026)

- **Fail-closed config.** Production requires explicit `DATABASE_URL`, a 32+ character `JWT_ACCESS_SECRET`, `APP_BASE_URL`, `ADMIN_ORIGIN`, `STAFF_ORIGIN`, `DATABASE_SSL=true`, and a metrics token. Origins must be absolute HTTPS URLs and cannot be localhost. Swagger must be disabled. The API also requires HTTPS S3 credentials, SSE, a malware scanner, and an encrypted database. The worker separately requires an HTTPS notification gateway, a 32+ character HMAC secret, and DB TLS. Unit tests cover these refusals.
- **API security.** Helmet headers, HSTS in production, tighter CORS (only configured origins plus optional `CORS_EXTRA_ORIGINS`), no `X-Powered-By`, docs mounted only when `ENABLE_API_DOCS=true`, and constant-time bearer authentication for `/metrics`.
- **Operational health.** `/health/live` is process liveness; `/health/ready` checks PostgreSQL and requires at least one applied migration; health and metrics responses are `no-store`.
- **Database connections.** Configurable pool size, connect/query/statement timeouts, and verified TLS with an optional CA file (`DATABASE_SSL_CA`).
- **Web sessions.** Admin and staff tokens moved from `localStorage` to `sessionStorage`, with stable per-tab device IDs, scheduled refresh two minutes before access-token expiry, cancellation-safe refresh, and server-side revocation on sign-out. Demo credentials only render when `NEXT_PUBLIC_DEMO_MODE=true`.
- **Web headers and output.** Both Next.js consoles set CSP, HSTS in production, `nosniff`, `DENY` framing, referrer and permissions policies, and disable `X-Powered-By`. Standalone output is opt-in for containers so Windows local builds keep working.
- **Deployment artifacts.** Non-root multi-stage Dockerfiles for API/admin/staff, a production Compose topology with read-only API filesystem and dropped capabilities, Caddy automatic HTTPS, `.env.production.example`, `.dockerignore`, and CI image builds.
- **Runbook.** [docs/OPERATIONS.md](./OPERATIONS.md) documents prerequisites, deployment, migrations, health checks, backups, monitoring, rotation, incident response, and the external go-live blockers.

### Supabase deployment (19 November 2026)

- Project `rxlpjvrprbbpmopngpbb` (`RADD`) is linked; all five Supabase CLI migrations are applied. The remote database has 57 public tables, all 57 with RLS enabled; `anon` and `authenticated` have no table or sequence privileges. The publishable key is therefore denied by the Data API, while the server-only secret key can reach it.
- The API connects through the session pooler with verified TLS using the public Supabase CA committed at `db/certs/supabase-prod-ca-2021.crt`. The database password is only in the git-ignored `.env`.
- `/api/v1/health/ready` returns `200` against Supabase with five applied migrations. Readiness accepts either the local `schema_migrations` table or the Supabase CLI's `supabase_migrations.schema_migrations` history.
- The SAMPLE seed was loaded into this empty Supabase project for verification. Catalog, zones, OTP request/verify, `/me` and an authenticated empty booking list were exercised over HTTP; the local integration suite still passes 15/15. Do not treat the SAMPLE data as production data.
- The application still connects as the privileged `postgres` role; a dedicated least-privilege API role, managed object storage and the real SMS/payment adapters remain production work.

### Interface system (2026 refresh)

A shared "palm operations" language across the admin, staff, and customer surfaces: warm paper surfaces, deep palm ink, a single lime action accent, self-hosted IBM Plex Sans Arabic (400–700), tabular numerals, 16–26px radii, hairline borders, and restrained motion with a `prefers-reduced-motion` fallback. The mechanical design detector reports no anti-patterns on the changed web surfaces.

Admin uses a dark right sidebar with role-aware workspace navigation, a sticky context bar with Riyadh time, an editorial operations overview, semantic status pills, and redesigned tables, booking detail, dispatch, finance, audit and settings views. Staff uses a field-oriented shell with large tap targets, a shift summary, a job queue with active-state treatment, gated address cards, a checklist, and a prominent next-action bar. Arabic RTL is preserved throughout; no API contracts or business logic changed.

### Admin console (Next.js, Arabic RTL)

OTP + password/TOTP admin login, overview metrics, booking list/detail, state transitions, crew suggestions and assignment, dispatch queues, finance refunds with step-up, audit viewer, read-only settings.

### Staff console (Next.js, Arabic RTL)

OTP login, today/upcoming/all jobs, address and phone gated until the job window, checklist toggles, job transitions, completion code, incident reporting.

### Customer app (Flutter, Arabic RTL) — source only

OTP login, service browsing, quantity and price preview, addresses with coordinates, availability and holds, booking, payment intent and hosted-checkout launch, booking list. Added a shared theme, self-hosted Arabic type, a designed login/hero, service cards, booking status cards, and a persistent checkout total bar. **Still not compiled, analyzed, or run.**

## Not built / known gaps

These are real gaps, not polish:

1. **Flutter app is unverified.** No SDK on the build machine: no analyze, no build, no device test, including the new theme and redesigned screens. Push, deep links, photo upload, maps, iOS release config and cancellation/reschedule UI are absent.
2. **No real SMS.** OTP uses a log adapter in development; production adapter is required before any real login.
3. **No real payment provider.** Demo adapter only; no licensed gateway, no 3-D Secure, no settlement, no reconciliation with a provider, no payout logic (by design no payouts). Hosted checkout is a placeholder flow.
4. **No managed photo storage or scanner yet.** The S3 upload/scan/signed-URL code is implemented and exercised against local S3Mock, but no managed private bucket, KMS key, lifecycle policy or ClamAV service has been provisioned. Local S3Mock is development/test only.
5. **No real notification provider.** The outbox worker, retry/dead-letter handling and signed gateway contract exist, but the gateway itself, an SMS provider, and FCM credentials are external. Production refuses the log adapter.
6. **Rate limiting is in-memory.** Correct for one process; needs Redis (or gateway) for multiple instances.
7. **Invoices/receipts are not ZATCA-compliant e-invoices.** They are internal records. VAT registration, tax treatment, invoice format and e-invoicing integration require an accountant and local adviser.
8. **No change-order settlement.** Extra work/additional charges after job start are not priced and settled through the payment flow.
9. **Dispatcher tooling is manual.** Suggestions and queues exist; no route optimization, live tracking, auto-assignment or SLA escalation.
10. **Deployment artifacts exist, but no environment has been provisioned.** There is no IaC/cloud account, managed secret store, DNS, backup/PITR configuration, object-storage replication/lifecycle policy, WAF/CDN, centralized monitoring/alerting, load test or penetration test. The Compose stack and runbook are ready, but nothing has been deployed and the API intentionally exits until payment/SMS adapters exist.
11. **Content is sample content.** Arabic/English text is in code (`packages/i18n`), not a CMS; legal pages, terms and privacy text must be supplied and reviewed.
12. **No retention/erasure jobs.** Audit is append-only by design, but personal-data retention, export and deletion workflows are undefined.
13. **Single-city assumption is enforced in data, not operations.** Zones are seeded polygons for Buraidah; adding cities is a configuration + operations task.
14. **No real customer data or API keys are included.** All seed data is fictional.
15. **No browser-based visual QA was performed.** The consoles typecheck, build, and pass the design detector, but layout, focus order, zoom, and screen-reader behavior at real viewport sizes have not been manually or automatically inspected in a browser. Do that before launch, including Arabic text expansion and 200% zoom.

## Compliance and product assumptions (not legal advice)

Flagged for a Saudi accountant/local adviser before launch:

- VAT registration status, rate, inclusive/exclusive pricing and invoice requirements.
- ZATCA e-invoicing phase applicability and technical integration.
- Consumer cancellation/refund rights and how they map to the refund state machine.
- Municipal/health permits, insurance and worker-safety obligations for cleaning staff.
- PDPL obligations: lawful basis, retention, breach notification, cross-border processing, processor agreements.
- Payment-provider licensing/contracting and any escrow or settlement requirements.

Owner decisions still open:

1. Choose and contract the payment gateway; confirm 3-D Secure, refunds and webhook signing.
2. Choose an SMS provider, sender ID and FCM project; implement the signed notification gateway and delivery receipts.
3. Approve price list, tiers, surcharges, promo policy, working hours and Friday/holiday rules.
4. Approve service zones as polygons and the out-of-zone handling policy.
5. Approve cancellation, reschedule, no-show and refund rules, including approval thresholds.
6. Approve VAT/tax configuration and invoice content with an accountant.
7. Approve privacy policy, terms, retention periods and data-processing agreements.
8. Decide launch operations: staffing, dispatch SLA, incident handling and support hours.
9. Decide production hosting/region, backup RPO/RTO, monitoring and on-call.
10. Decide whether Phase 2 services (pest control, plumbing, etc.) remain out of scope for launch.
11. Select managed S3-compatible storage, encryption/KMS and a malware-scanning service; approve photo retention and lifecycle rules.

## How to reproduce verification

```bash
pnpm install
pnpm dev:up                 # PostGIS container
pnpm db:migrate
pnpm db:seed
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
DATABASE_URL=postgres://buraidah:buraidah_local_only@localhost:5432/buraidah pnpm test:integration

# Optional local worker smoke (log adapter; never use in production)
NODE_ENV=test DATABASE_URL=postgres://buraidah:buraidah_local_only@localhost:5432/buraidah \
  NOTIFICATION_PUSH_ADAPTER=log WORKER_METRICS_PORT=4100 pnpm --filter @buraidah/api worker
pnpm --filter @buraidah/api check:routes
pnpm openapi:check

# Container images (same commands CI runs)
docker build -f apps/api/Dockerfile -t buraidah-api:ci .
docker build -f apps/admin/Dockerfile --build-arg NEXT_PUBLIC_API_BASE=https://api.example.sa/api/v1 -t buraidah-admin:ci .
docker build -f apps/staff-web/Dockerfile --build-arg NEXT_PUBLIC_API_BASE=https://api.example.sa/api/v1 -t buraidah-staff:ci .
```

Integration tests build the API and boot `dist/src/main.js` on port 4123, then call it over HTTP. The worker integration test uses the same real database and a capturing/failing sender, so no external SMS calls occur. Tests require a migrated and seeded database, and delete the seed customer's OTP rows to bypass the resend cooldown. Deployment steps are in [OPERATIONS.md](./OPERATIONS.md).
