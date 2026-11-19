# Milestone plan

Each milestone ends with a working vertical slice: migrations, API, UI, tests, docs. No milestone is "done" without evidence recorded in STATUS.md.

## M0 — Foundations (done)

- Monorepo, TypeScript strict, ESLint/Prettier, CI skeleton.
- Money package (halalas, allocation), contracts (state machines, permissions, schemas), i18n.
- PostGIS schema, migrations, SAMPLE seed, Docker compose.
- Acceptance: packages build; money/contracts/i18n tests pass; migrations and seed run on PostGIS.

## M1 — Customer booking slice (mostly done)

- OTP auth, sessions, refresh rotation, step-up.
- Catalog, zones, addresses with PostGIS coverage check.
- Pricing preview with hash, availability, slot holds.
- Booking creation with idempotency and stale-price rejection.
- Provider-hosted demo checkout, signed webhook, ledger, receipt.
- Flutter customer app source.
- Acceptance: end-to-end integration test from OTP to receipt passes.
- Remaining: real Flutter build/analyze, real payment provider, SMS.

## M2 — Dispatch and field operations (MVP done)

- Crews, availability, zone-scoped queues, assignment suggestions.
- Staff jobs with job-window privacy, checklist, transitions, completion code, incidents.
- Admin console: dispatch and booking detail.
- Staff web console.
- Acceptance: assign a confirmed job and walk it through completion with guard failures tested.
- Remaining: photo upload/AV, deeper dispatcher UX, offline queue, notification worker.

## M3 — Money controls (MVP done)

- Refund request/approval with step-up, self-approval block, threshold.
- Credit notes, reconciliation, CSV export, complimentary bookings.
- Finance UI for refunds.
- Acceptance: integration test proves step-up required, self-approval blocked, second approver works.
- Remaining: real provider refunds, settlement import, accounting system mapping, tax invoices.

## M4 — Trust, privacy and support (partial)

- Consent documents and records, account deletion request with blockers.
- Support tickets, reviews with moderation, notification preferences.
- Audit log viewer, append-only database triggers.
- Acceptance: deletion blocked by active booking/refund; audit entries exist for money and booking actions.
- Remaining: legal copy, retention automation, data export, full support console.

## M5 — Production readiness (not started)

- Real SMS and payment providers; secrets management.
- Object storage + malware scanning; outbox worker and dead-letter queue.
- Redis rate limiting, distributed locks review, load test.
- Observability stack, alerting, on-call runbook, backups/restore drill.
- Security review/pen test, dependency and container scanning, CSP.
- Legal/tax sign-off, insurance, incident response, staff training.
- Flutter release builds and store submissions.
- Acceptance: staging soak test, restore drill, signed-off compliance checklist.

## M6 — Phase 2 candidates (out of scope)

- Additional trades, multi-city, marketplace or provider model, subscriptions, loyalty, dynamic routing, real-time tracking.
