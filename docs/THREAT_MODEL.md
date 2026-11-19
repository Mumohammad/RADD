# Threat model and risk register

## Assets

- Customer identity: phone, name, addresses, contact data.
- Job location and access notes, especially before/after service.
- Money movements: payment intents, ledger, refunds, receipts/credit notes.
- Staff and dispatch integrity: assignments, job status, completion codes.
- Audit trail and consent records.

## Trust boundaries

1. Customer/staff/admin browsers and app → API over HTTPS.
2. API → PostgreSQL (private network; TLS in production).
3. Payment provider → API webhook (unsigned internet traffic; verified by HMAC).
4. API → private S3 bucket and ClamAV scanner (implemented; managed services not provisioned).
5. Worker → owner-supplied notification gateway over signed HTTPS (gateway/provider not contracted).
6. Staff device → customer address/phone, gated by the job window.

## Threats and controls

| Threat                          | Control                                                                                                                                | Residual risk                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Stolen access token             | Short-lived access tokens (15 min), refresh rotation, device binding, reuse detection revokes the family, session revocation on logout | Token theft before expiry; no device attestation                                 |
| OTP brute force / SMS abuse     | 6-digit codes hashed with server secret, max attempts, TTL, resend cooldown, hourly budget, per-route rate limit                       | In-memory counters do not survive restart or scale horizontally                  |
| OTP interception                | Short TTL, single use                                                                                                                  | SMS is not end-to-end secure; real gateway not integrated                        |
| Privilege escalation            | Permission matrix per route, guard fails closed, dispatcher zone scoping, admin login requires TOTP                                    | Misconfigured role grants; no periodic access review yet                         |
| Self-approved refund            | Requester ≠ approver, threshold requires administrator, step-up token                                                                  | Two colluding administrators remain possible; needs segregation-of-duties review |
| Forged payment success          | Only signed webhooks change payment state; amount/currency/state matching; replay table; demo completion refuses production            | Demo provider is not a real payment integration                                  |
| Webhook replay                  | Unique provider event ID, processed_at, outcome                                                                                        | Provider may reuse IDs incorrectly; reconciliation job required                  |
| Price manipulation              | Server recomputes price, canonical hash, stale-price rejection                                                                         | Client can retry with new hash; promotions need abuse monitoring                 |
| Double booking                  | Slot-hold exclusion constraint, transaction locks, crew assignment exclusion constraint                                                | Availability is per zone, not per individual crew capacity optimisation          |
| Duplicate booking/payment       | Idempotency-Key with request hash and stored response                                                                                  | Keys are per user/endpoint; client must reuse correctly                          |
| Staff sees address too early    | Job-window check; address/phone only returned when open; each read logged                                                              | Staff can screenshot data once visible                                           |
| Audit tampering                 | Append-only triggers on audit/ledger, database permissions                                                                             | A database superuser can still alter data; ship logs off-box in production       |
| PII leakage in logs             | Logger avoids bodies/secrets; OTP only in non-production log adapter; personal-data access log                                         | Log aggregation access controls must be configured                               |
| Deletion vs financial retention | Deletion request blocked by active booking/refund; scheduled after grace period                                                        | Legal retention periods are unconfirmed                                          |
| Dependency/supply chain         | pnpm lockfile, CI secret scan, pinned Node                                                                                             | No SBOM/signing yet                                                              |
| Admin console XSS               | React escaping, no `dangerouslySetInnerHTML`, CSP/nosniff/frame-deny headers                                                           | CSP allows inline styles for the current design; review before loosening further |
| Malicious job photo             | Server-side multipart, magic-byte allowlist (no SVG), size cap, ClamAV scan, private objects, server-minted keys                       | Scanner availability is a hard dependency; infected objects are never recorded   |
| Notification spoofing/replay    | Worker→gateway HMAC timestamp/signature, HTTPS-only in production, idempotency key, notification dedupe index                          | Gateway/provider contracts and delivery receipts are not yet implemented         |
| SSRF via storage/gateway config | Production validates absolute HTTPS URLs and rejects localhost                                                                         | DNS rebinding and private-IP egress controls require network policy              |

## Risk register

| ID  | Risk                                          | Likelihood | Impact | Owner action                                                                               |
| --- | --------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------ |
| R1  | No licensed payment provider contracted       | High       | High   | Select provider, complete KYC, replace demo adapter, test refunds/settlement               |
| R2  | No real SMS gateway                           | High       | High   | Contract SMS provider, register sender, remove log adapter                                 |
| R3  | VAT/e-invoicing requirements unknown          | High       | High   | Accountant + ZATCA review before issuing invoices                                          |
| R4  | Privacy notice/retention not approved         | High       | High   | Legal review; set retention and deletion policy                                            |
| R5  | Refund policy wording untested legally        | Medium     | High   | Legal review; encode approved policy, not assumptions                                      |
| R6  | Managed photo storage/scanner not provisioned | Medium     | Medium | Provision private bucket, KMS/SSE, lifecycle, ClamAV; test infected and scanner-down paths |
| R7  | Notification gateway/provider not contracted  | High       | Medium | Implement signed gateway against chosen SMS/FCM provider; monitor dead letters             |
| R8  | Rate limiting is per-process                  | Medium     | Medium | Move to Redis before horizontal scaling                                                    |
| R9  | Flutter app uncompiled in this environment    | High       | Medium | Install Flutter SDK, run analyze/build on Android and iOS                                  |
| R10 | Dispatcher UI is MVP-thin                     | Medium     | Medium | Add drag/drop scheduling, conflict explanations, map view                                  |
| R11 | Change-order payment settlement incomplete    | Medium     | Medium | Define and implement change-order payment/refund flow                                      |
| R12 | Completion code delivery channel unconfirmed  | Medium     | Medium | Decide SMS/app display and anti-sharing controls                                           |
| R13 | No real observability backend/alerts          | Medium     | Medium | Ship metrics/logs to a managed backend with alert routes                                   |
| R14 | iOS build/tooling unverified                  | Medium     | Medium | macOS CI, signing, App Store review                                                        |
| R15 | Arabic content/legal copy not reviewed        | Medium     | Medium | Native Arabic copy review and legal approval                                               |
