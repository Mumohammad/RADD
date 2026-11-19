# Entity relationship diagram

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--|| customer_profiles : customer
  users ||--o| staff_profiles : staff
  users ||--o{ notification_preferences : has
  users ||--o{ addresses : owns
  users ||--o{ consents : accepts
  users ||--o{ otp_challenges : receives
  users ||--o{ data_deletion_requests : requests

  zones ||--o{ addresses : contains
  zones ||--o{ crews : hosts
  zones ||--o{ dispatcher_zones : scoped
  zones }o--o{ services : service_zones

  service_categories ||--o{ services : groups
  services ||--o{ service_options : options
  services ||--o{ price_rules : rules
  services ||--o{ price_rules_surcharge : surcharges
  tax_rates ||--o{ services : applies
  cancellation_policies ||--o{ services : applies

  addresses ||--o{ slot_holds : holds
  services ||--o{ bookings : booked_as
  bookings ||--o{ booking_items : contains
  bookings ||--|| booking_addresses : snapshots
  bookings ||--o{ state_transitions : history
  bookings ||--o{ quotes : quotes
  bookings ||--o{ payment_intents : payments
  bookings ||--o{ invoices : receipts
  bookings ||--o{ refunds : refunds
  bookings ||--o{ staff_assignments : assigned
  bookings ||--o{ job_checklists : checklist
  bookings ||--o{ job_photos : photos
  bookings ||--o{ job_events : incidents
  bookings ||--o{ support_tickets : support
  bookings ||--o| reviews : review

  payment_intents ||--o{ ledger_entries : posts
  payment_intents ||--o{ payment_events : webhook_events
  refunds ||--o{ ledger_entries : reverses
  invoices ||--o| invoices : credit_note

  crews ||--o{ crew_members : includes
  crew_members }o--|| staff_profiles : member
  crews ||--o{ availability_slots : availability
  crews ||--o{ staff_assignments : dispatched

  users ||--o{ audit_logs : acts
  system_settings
  feature_flags
  outbox_events
  idempotency_keys
```

## Key constraints

- `bookings.total_halalas = subtotal - discount + tax` is enforced by application logic and tested in the pricing engine; all money columns are `integer`.
- `booking_addresses` stores a JSON snapshot plus a PostGIS point for audit and dispute handling.
- `staff_assignments` has a PostgreSQL exclusion constraint preventing overlapping active jobs for the same staff member.
- `slot_holds` has an exclusion constraint preventing two active holds for the same zone/time.
- `audit_logs` and ledger tables have triggers that reject `UPDATE` and `DELETE`.
- `payment_events` has a unique provider event key for replay protection.
- Numbering uses sequences (`booking_number_seq`, invoice/credit-note sequences) inside transactions.
