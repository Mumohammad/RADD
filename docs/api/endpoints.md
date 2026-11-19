# API endpoints

Base URL: `/api/v1`. All authenticated routes require `Authorization: Bearer <access token>`. Money is integer halalas; timestamps are UTC ISO-8601 and render in Asia/Riyadh.

There is no standalone `/api/v1/payments` collection: payment actions are nested under a booking (`/api/v1/bookings/{id}/payment-intent`, `/api/v1/bookings/{id}/receipt`) and finance under `/api/v1/admin/payments`.

Errors use RFC 9457 problem details with a stable `code` and `requestId`. Every route declares `@Public` or `@RequirePermission`; the guard fails closed.

## admin

| Method | Path                                          | Summary |
| ------ | --------------------------------------------- | ------- |
| GET    | `/api/v1/admin/audit-logs`                    |         |
| GET    | `/api/v1/admin/bookings`                      |         |
| GET    | `/api/v1/admin/bookings/{id}`                 |         |
| POST   | `/api/v1/admin/bookings/{id}/assign`          |         |
| POST   | `/api/v1/admin/bookings/{id}/cancel`          |         |
| POST   | `/api/v1/admin/bookings/{id}/complimentary`   |         |
| POST   | `/api/v1/admin/bookings/{id}/reschedule`      |         |
| POST   | `/api/v1/admin/bookings/{id}/transition`      |         |
| POST   | `/api/v1/admin/bookings/{id}/unassign`        |         |
| GET    | `/api/v1/admin/catalog/services`              |         |
| POST   | `/api/v1/admin/catalog/services`              |         |
| PATCH  | `/api/v1/admin/catalog/services/{id}`         |         |
| POST   | `/api/v1/admin/catalog/services/{id}/options` |         |
| POST   | `/api/v1/admin/catalog/services/{id}/status`  |         |
| POST   | `/api/v1/admin/catalog/services/{id}/zones`   |         |
| GET    | `/api/v1/admin/crews`                         |         |
| POST   | `/api/v1/admin/crews`                         |         |
| POST   | `/api/v1/admin/crews/{id}/availability`       |         |
| GET    | `/api/v1/admin/dispatch/queues`               |         |
| GET    | `/api/v1/admin/dispatch/suggestions`          |         |
| PATCH  | `/api/v1/admin/feature-flags`                 |         |
| GET    | `/api/v1/admin/finance/export`                |         |
| GET    | `/api/v1/admin/metrics`                       |         |
| GET    | `/api/v1/admin/overview`                      |         |
| GET    | `/api/v1/admin/payments`                      |         |
| POST   | `/api/v1/admin/payments/reconcile`            |         |
| POST   | `/api/v1/admin/quotes`                        |         |
| POST   | `/api/v1/admin/quotes/{id}/send`              |         |
| GET    | `/api/v1/admin/refunds`                       |         |
| POST   | `/api/v1/admin/refunds`                       |         |
| POST   | `/api/v1/admin/refunds/{id}/approve`          |         |
| GET    | `/api/v1/admin/reviews`                       |         |
| POST   | `/api/v1/admin/reviews/{id}/moderate`         |         |
| GET    | `/api/v1/admin/settings`                      |         |
| PATCH  | `/api/v1/admin/settings`                      |         |
| GET    | `/api/v1/admin/staff`                         |         |
| GET    | `/api/v1/admin/support/tickets`               |         |
| POST   | `/api/v1/admin/support/tickets/{id}/messages` |         |
| PATCH  | `/api/v1/admin/support/tickets/{id}/status`   |         |
| GET    | `/api/v1/admin/zones`                         |         |
| POST   | `/api/v1/admin/zones`                         |         |

## app

| Method | Path                 | Summary |
| ------ | -------------------- | ------- |
| GET    | `/api/v1/app/config` |         |

## auth

| Method | Path                       | Summary                                                 |
| ------ | -------------------------- | ------------------------------------------------------- |
| POST   | `/api/v1/auth/admin/login` | Password + TOTP sign-in for administrator roles         |
| POST   | `/api/v1/auth/logout`      |                                                         |
| POST   | `/api/v1/auth/otp/request` | Send a one-time code to a Saudi mobile number           |
| POST   | `/api/v1/auth/otp/verify`  | Verify a one-time code and start a device-bound session |
| POST   | `/api/v1/auth/refresh`     |                                                         |
| POST   | `/api/v1/auth/step-up`     |                                                         |

## availability

| Method | Path                   | Summary |
| ------ | ---------------------- | ------- |
| GET    | `/api/v1/availability` |         |

## bookings

| Method | Path                                         | Summary |
| ------ | -------------------------------------------- | ------- |
| POST   | `/api/v1/bookings`                           |         |
| GET    | `/api/v1/bookings`                           |         |
| GET    | `/api/v1/bookings/{id}`                      |         |
| POST   | `/api/v1/bookings/{id}/cancel`               |         |
| GET    | `/api/v1/bookings/{id}/cancellation-preview` |         |
| POST   | `/api/v1/bookings/{id}/payment-intent`       |         |
| GET    | `/api/v1/bookings/{id}/quotes`               |         |
| GET    | `/api/v1/bookings/{id}/receipt`              |         |
| POST   | `/api/v1/bookings/{id}/reschedule`           |         |

## catalog

| Method | Path                              | Summary |
| ------ | --------------------------------- | ------- |
| GET    | `/api/v1/catalog/categories`      |         |
| GET    | `/api/v1/catalog/services`        |         |
| GET    | `/api/v1/catalog/services/{slug}` |         |

## consent

| Method | Path                        | Summary |
| ------ | --------------------------- | ------- |
| GET    | `/api/v1/consent/documents` |         |

## consents

| Method | Path               | Summary |
| ------ | ------------------ | ------- |
| POST   | `/api/v1/consents` |         |

## demo

| Method | Path                                        | Summary |
| ------ | ------------------------------------------- | ------- |
| POST   | `/api/v1/demo/checkout/{intentId}/complete` |         |

## health

| Method | Path                   | Summary |
| ------ | ---------------------- | ------- |
| GET    | `/api/v1/health/live`  |         |
| GET    | `/api/v1/health/ready` |         |

## me

| Method | Path                                  | Summary |
| ------ | ------------------------------------- | ------- |
| GET    | `/api/v1/me`                          |         |
| PATCH  | `/api/v1/me`                          |         |
| GET    | `/api/v1/me/addresses`                |         |
| POST   | `/api/v1/me/addresses`                |         |
| PATCH  | `/api/v1/me/addresses/{id}`           |         |
| DELETE | `/api/v1/me/addresses/{id}`           |         |
| POST   | `/api/v1/me/addresses/validate`       |         |
| GET    | `/api/v1/me/consents`                 |         |
| POST   | `/api/v1/me/deletion-request`         |         |
| GET    | `/api/v1/me/notification-preferences` |         |
| PATCH  | `/api/v1/me/notification-preferences` |         |

## metrics

| Method | Path              | Summary |
| ------ | ----------------- | ------- |
| GET    | `/api/v1/metrics` |         |

## pricing

| Method | Path                      | Summary |
| ------ | ------------------------- | ------- |
| POST   | `/api/v1/pricing/preview` |         |

## quotes

| Method | Path                          | Summary |
| ------ | ----------------------------- | ------- |
| POST   | `/api/v1/quotes/{id}/respond` |         |

## reviews

| Method | Path              | Summary |
| ------ | ----------------- | ------- |
| POST   | `/api/v1/reviews` |         |

## slot-holds

| Method | Path                 | Summary |
| ------ | -------------------- | ------- |
| POST   | `/api/v1/slot-holds` |         |

## staff

| Method | Path                                      | Summary |
| ------ | ----------------------------------------- | ------- |
| GET    | `/api/v1/staff/job-window-settings`       |         |
| GET    | `/api/v1/staff/jobs`                      |         |
| GET    | `/api/v1/staff/jobs/{id}`                 |         |
| POST   | `/api/v1/staff/jobs/{id}/checklist/{key}` |         |
| GET    | `/api/v1/staff/jobs/{id}/customer-call`   |         |
| POST   | `/api/v1/staff/jobs/{id}/events`          |         |
| POST   | `/api/v1/staff/jobs/{id}/photos`          |         |
| POST   | `/api/v1/staff/jobs/{id}/transitions`     |         |

## support

| Method | Path                                    | Summary |
| ------ | --------------------------------------- | ------- |
| POST   | `/api/v1/support/tickets`               |         |
| GET    | `/api/v1/support/tickets`               |         |
| GET    | `/api/v1/support/tickets/{id}/messages` |         |
| POST   | `/api/v1/support/tickets/{id}/messages` |         |

## webhooks

| Method | Path                                   | Summary |
| ------ | -------------------------------------- | ------- |
| POST   | `/api/v1/webhooks/payments/{provider}` |         |

## zones

| Method | Path            | Summary |
| ------ | --------------- | ------- |
| GET    | `/api/v1/zones` |         |
