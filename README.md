# Buraidah Home Services Platform

Company-owned home-services MVP for Buraidah, Saudi Arabia. Arabic-first with RTL, SAR in integer halalas, Asia/Riyadh display time, and PostgreSQL + PostGIS coverage checks.

This repository contains a production-minded **MVP**, not a production deployment. Read [docs/STATUS.md](./docs/STATUS.md) before using it with real customers, money, or personal data.

## Stack

- API: NestJS 11 + TypeScript, Kysely, PostgreSQL 16 + PostGIS, OpenAPI/Swagger.
- Customer app: Flutter (Arabic RTL) — source only in this environment.
- Admin console: Next.js 15 App Router (Arabic RTL).
- Staff console: Next.js 15 App Router (Arabic RTL).
- Shared: `@buraidah/money`, `@buraidah/contracts`, `@buraidah/i18n`.
- Tooling: pnpm workspaces, Turborepo, ESLint, Prettier, Vitest, GitHub Actions.

## Quick start (local)

Requirements: Node 22+, pnpm 10+, Docker Desktop.

```bash
pnpm install
cp .env.example .env
pnpm dev:up            # PostgreSQL + PostGIS on :5432
docker compose up -d --wait s3mock   # optional: local S3 for photo-upload work
pnpm db:migrate
pnpm db:seed           # SAMPLE data; refuses production and non-empty DBs
pnpm dev               # API :4000, admin :3001, staff :3002
```

Admin: `http://localhost:3001` — `admin@sample.local` / `SampleAdmin!2026` + current TOTP for secret `JBSWY3DPEHPK3PXP` (`pnpm --filter @buraidah/api totp`).

Staff: `http://localhost:3002` — phone `+966500000002`; in development the OTP is returned by the API and shown on screen (never in production).

Customer API seed phone: `+966500000001`. SAMPLE coordinates fall inside the central Buraidah zone.

API docs while running: `http://localhost:4000/api/v1/docs` and `/api/v1/docs-json`.

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:integration   # requires PostgreSQL/PostGIS and seeded SAMPLE data
pnpm openapi:check
pnpm --filter @buraidah/api check:routes
```

Integration tests build the API and boot `dist/src/main.js` on port 4123, then exercise the real HTTP API plus the PostgreSQL-backed notification outbox worker.

## Repository layout

```
apps/api                 NestJS API (modular monolith) + notification worker
apps/admin               Admin/dispatch/finance console
apps/staff-web           Staff job console
mobile/customer_app      Flutter customer app (unverified here)
packages/money           Integer halalas and allocation
packages/contracts       State machines, permissions, Zod schemas
packages/i18n            Arabic/English text and Riyadh formatting
db/migrations            Explicit SQL migrations (source of truth)
supabase                 Supabase link/config and CLI migration mirror
docs                     Scope, architecture, ERD, states, threats, roadmap, status
```

## Safety rules baked in

- Money is integer halalas; `parseFloat` is banned by lint.
- Every route is public or permission-guarded; the guard fails closed.
- Booking and payment-intent creation require `Idempotency-Key`.
- Payment success comes only from a verified signed webhook.
- Refunds require step-up and a different approver; large refunds require an administrator.
- Audit and ledger tables reject updates/deletes at the database level.
- Production startup refuses the demo payment adapter and log OTP adapter.
- Photo uploads are content-checked, malware-scanned, server-keyed and private; completion requires clean photos.
- The notification worker retries with backoff and dead-letters exhausted outbox events.
- SAMPLE seed refuses production.

## Known limitations

The S3 photo pipeline and notification worker are implemented, but the real SMS/FCM gateway, licensed payment provider, managed object storage/malware scanner, Redis rate limiting, the Flutter build, and all legal/tax approvals are **not** complete. Details and owner decisions are in [docs/STATUS.md](./docs/STATUS.md). Deployment prerequisites, the TLS Compose topology, worker operation, migrations, backups and incident steps are in [docs/OPERATIONS.md](./docs/OPERATIONS.md).

For production, copy `.env.production.example` to `.env.production` and follow the runbook. The API deliberately refuses to start with the demo payment adapter or log-only OTP delivery; do not weaken those checks to make a demo deployment boot.
