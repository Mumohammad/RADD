# Architecture

## Context

```mermaid
flowchart LR
  Customer[Customer app<br/>Flutter, Arabic RTL] -->|HTTPS JSON| API[NestJS API<br/>modular monolith]
  Admin[Admin dashboard<br/>Next.js] -->|HTTPS JSON| API
  Staff[Staff web<br/>Next.js] -->|HTTPS JSON| API
  API -->|SQL| PG[(PostgreSQL 16 + PostGIS)]
  API -->|signed webhooks| Provider[Payment provider<br/>demo adapter in MVP]
  Provider -->|signed events| API
  API -->|private S3 upload / signed URL| S3[(S3-compatible object storage<br/>managed in production)]
  API -->|outbox rows in PostgreSQL| Worker[Notification worker<br/>separate process]
  Worker -->|signed HTTPS| Gateway[Notification gateway<br/>owner-supplied adapter]
  Gateway --> SMS[SMS / FCM provider<br/>not yet contracted]
```

## Deployment units

| Unit             | Path                  | Responsibility                                                                                                          |
| ---------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| API              | `apps/api`            | Auth, catalog, pricing, availability, bookings, quotes, payments, dispatch, staff, support, admin, audit, photo uploads |
| Worker           | `apps/api/src/worker` | Claims outbox rows, sends notifications, retries, dead-letters, health/metrics                                          |
| Customer app     | `mobile/customer_app` | Arabic-first booking experience                                                                                         |
| Admin console    | `apps/admin`          | Dispatch, bookings, finance/refunds, audit, settings (read)                                                             |
| Staff console    | `apps/staff-web`      | Job list, job-window details, checklist, transitions                                                                    |
| Shared contracts | `packages/contracts`  | State machines, permission matrix, Zod schemas                                                                          |
| Money            | `packages/money`      | Integer halalas, allocation, parsing/formatting                                                                         |
| i18n             | `packages/i18n`       | Arabic/English strings and Riyadh formatting                                                                            |
| Database         | `db/migrations`       | Explicit SQL migrations, constraints and triggers                                                                       |

The API is a modular monolith. Each module owns its tables and exposes a service; cross-module effects use tickets/outbox rather than distributed transactions.

## Request pipeline

1. `attachRequestId` adds a request ID; `requestLogger` logs method/path/status/duration and records Prometheus counters/histograms using the matched route template.
2. Fixed-window rate limiting (single instance; Redis required when scaled).
3. Global `AuthGuard`: public route or bearer token → active session → permission matrix → optional step-up token.
4. Zod body validation pipe.
5. Controller → service → Kysely transaction.
6. Problem-details error filter returns a stable `code` and `requestId`.
7. Audit and outbox rows are written in the same transaction as the state change.

## Pricing and availability

- The pricing engine is pure TypeScript: fixed, per-unit, all-units tiers, marginal tiers, options, add-ons, minimums, day surcharges, promotions, exclusive/inclusive tax, largest-remainder allocation.
- The engine returns a canonical `pricingHash`; booking creation recomputes and rejects stale hashes.
- Availability is computed from work hours, service duration + buffer, lead time, booking horizon, crew availability per zone, existing bookings, active holds, daily cap and kill switches.
- PostgreSQL exclusion constraints are the final guard against overlapping crew assignments and duplicate slot holds.

## Payments

- Provider adapter interface (`createIntent`, `refund`, `buildSignedEvent`, `verifyWebhook`).
- The MVP adapter is explicitly local/test and refuses to construct in production.
- Webhook handling: HMAC-SHA256 over timestamp + raw body, timestamp tolerance, replay table (`payment_events` with unique provider event ID), intent/amount/currency checks.
- Ledger entries are append-only. Receipts and credit notes use database sequences.
- Late capture after a slot is lost creates a refund for manual/automatic settlement rather than silently confirming.

## Data and migrations

- `db/migrations/0001_baseline.sql`: schema, PostGIS, constraints, triggers, numbering sequences.
- `0002_numbering_and_uniqueness.sql`, `0003_operations.sql`: numbering and dispatch/completion fields.
- `0004_delivery.sql`: outbox error/lease fields, notification idempotency and delivery indexes.
- Kysely provides typed queries; no ORM magic and no schema push.
- SAMPLE seed refuses production and refuses a non-empty database.

## Photos and notifications

- Staff photos are multipart uploads. The API detects JPEG/PNG/WebP from magic bytes, rejects other formats (including SVG), scans through ClamAV INSTREAM, and only then writes a clean row. Object keys are server-generated under `bookings/{bookingId}/`; clients never supply a storage key.
- Objects are private and served through short-lived presigned GET URLs. Job completion checks require clean photos, so an unscanned or infected upload cannot unlock the transition.
- Outbox workers claim rows with `FOR UPDATE SKIP LOCKED` and a visibility lease. Delivery is at-least-once: the gateway must enforce the signed idempotency key. Customer notifications are deduplicated by `(outbox_event_id, user_id, channel)`. Exhausted events are retained in `dead_letter_events`.

## Observability

- JSON logs with request IDs (pino); personal fields and secrets are redacted.
- API `/health/live`, `/health/ready` (database + applied migration check), and authenticated `/metrics` over Prometheus.
- Worker `/health/live`, `/health/ready`, and authenticated `/metrics` on a private port, with outbox pending/dead-letter gauges and delivery counters.
- Audit log UI for administrators.

## Deliberate simplifications

- In-memory rate limiter and login-failure counters: single instance only.
- The notification worker polls PostgreSQL instead of using a dedicated broker; adequate for MVP volume, revisit if outbox lag grows.
- The notification gateway and managed object storage/scanner are owner-supplied external components; local S3Mock and the log sender are development-only.
- OpenAPI is generated from decorators at runtime and exported to `docs/api/openapi.yaml`; it is not yet a CI-enforced source-of-truth diff.
