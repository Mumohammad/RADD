# Buraidah Home Services — Phase 1 pack

A company-owned home-services MVP for Buraidah. No marketplace, provider sign-up, bidding, subscriptions or payouts.

| Document                                 | Contents                                                           |
| ---------------------------------------- | ------------------------------------------------------------------ |
| [STATUS.md](./STATUS.md)                 | What is built, what was verified, known gaps and owner decisions   |
| [SCOPE.md](./SCOPE.md)                   | MVP scope, assumptions, explicit out-of-scope and compliance flags |
| [ARCHITECTURE.md](./ARCHITECTURE.md)     | System context, components, data flow, deployment                  |
| [ERD.md](./ERD.md)                       | Entity relationship diagram (Mermaid)                              |
| [STATE_MACHINES.md](./STATE_MACHINES.md) | Booking, quote, payment and refund lifecycles                      |
| [THREAT_MODEL.md](./THREAT_MODEL.md)     | Threat model and risk register                                     |
| [ROADMAP.md](./ROADMAP.md)               | Milestones and acceptance gates                                    |
| [api/endpoints.md](./api/endpoints.md)   | Route inventory generated from the running API                     |
| [api/openapi.yaml](./api/openapi.yaml)   | OpenAPI 3 document generated from the NestJS app                   |

Arabic is the default product language with RTL layout; English strings and document fields are prepared. Money is integer halalas in SAR. Business timestamps are stored in UTC and displayed in Asia/Riyadh.

**This is not production-ready.** Legal, tax, payment-provider and SMS decisions remain with the owner; see STATUS.md.
