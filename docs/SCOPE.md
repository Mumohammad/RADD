# Scope, assumptions and MVP definition

## Product model

The company owns demand, supply, pricing, staff, payments and support. Customers book directly. There is no third-party provider onboarding, no open marketplace, no bidding, no subscriptions, no provider payouts and no customer wallet.

## MVP services

1. Home and office cleaning (priced per room with options and add-ons).
2. AC cleaning (priced per indoor unit with variants and add-ons).

Only addresses inside published Buraidah zones can book. Zones, crews, service coverage, hours, lead time, horizon, caps and kill switches are configuration, not code.

## Core user journeys

- Customer: OTP sign-in → choose service/quantity/options → address inside a zone → see price preview → choose an available slot → create booking → provider-hosted payment → track status, reschedule or cancel within policy.
- Dispatcher: queue of unassigned/at-risk/late jobs → assign a matching crew in the same zone → monitor issues.
- Staff: OTP sign-in → today/upcoming jobs → job details only inside the job window → checklist → lifecycle transitions → completion code.
- Finance: captured payments, ledger, receipts, refund request and second approval with step-up.
- Administrator: catalog/zones, settings, feature flags, audit log, review moderation.

## Non-negotiable rules

- Money: integer halalas only; no floating point. SAR. Formatting may divide for display.
- Time: stored UTC, displayed Asia/Riyadh. Friday is closed in SAMPLE settings.
- Authorization: every route is `@Public` or `@RequirePermission`; the guard fails closed. Dispatchers are scoped to assigned zones.
- Audit: append-only `audit_logs`, protected by database triggers.
- Idempotency: booking creation and payment-intent creation require `Idempotency-Key`.
- Pricing integrity: a booking must present the current `pricingHash`; stale prices are rejected with `PRICE_CHANGED`.
- Payments: success is recognised only from a verified, signed provider webhook, never from a client redirect.
- Refunds: nobody approves their own refund; large refunds need an administrator; step-up is required.
- Privacy: job address/phone is visible to staff only inside the job window and each access is logged.

## Assumptions (to validate with the owner)

- One legal entity operates in Buraidah only during MVP; expansion is configuration but not contracted.
- Crews are company crews with a vehicle and staff; no individual gig workers.
- Customers pay online; cash is out of scope for MVP.
- The demo payment provider is a stand-in. A real Saudi-licensed provider must be selected and contracted.
- SMS OTP uses a log adapter locally. A real SMS provider is required before production.
- VAT/tax treatment, invoice wording, refund policy wording, privacy notice, retention periods and completion-code policy require accountant and legal review.

## Explicitly out of scope (Phase 2+)

- Provider marketplace, registration, bidding, payouts and ratings of providers.
- Subscriptions, memberships, wallets, loyalty points and gift cards.
- Deep cleaning, moving, pest control, plumbing, electrical and other trades.
- Multi-city operations, cross-region dispatch and dynamic routing optimisation.
- Native iOS build in this repository (Flutter source targets Android/iOS but iOS tooling is not verified here).
- Offline-first staff queue, push notifications, real-time GPS tracking.
- Real S3 uploads and malware scanning (interface and database fields exist; storage is not wired).
- Zakat/e-invoicing integration and production accounting export.

## Compliance flags — owner decisions required

These are deliberately **not invented** in code:

1. VAT registration status, rate, invoice format and e-invoicing (ZATCA) obligations.
2. Consumer-protection wording for cancellation, refunds and completion codes.
3. PDPL/privacy notice, lawful basis, retention and deletion timeline.
4. Payment provider licensing/contract and settlement account.
5. SMS sender registration and OTP wording.
6. Employment/contractor classification of cleaning staff.
7. Insurance for damage claims and incident handling.
8. Municipal/service licences for cleaning operations in Buraidah.

Until these are confirmed, the system ships SAMPLE settings, draft consent texts and a demo payment adapter. Production boot refuses the demo adapter and log OTP.
