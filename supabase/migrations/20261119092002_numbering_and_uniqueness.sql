-- Numbering series and financial uniqueness (MVP-069, MVP-071).
CREATE SEQUENCE IF NOT EXISTS booking_number_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS quote_number_seq START 5001;
CREATE SEQUENCE IF NOT EXISTS ticket_number_seq START 7001;

-- One receipt per captured payment, even if the webhook is retried.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_receipt_per_intent
  ON invoices (payment_intent_id) WHERE kind = 'receipt' AND payment_intent_id IS NOT NULL;
-- One credit note per refund.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_credit_note_per_refund
  ON invoices (refund_id) WHERE kind = 'credit_note' AND refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS bookings_zone_day_idx ON bookings (zone_id, slot_start);
CREATE INDEX IF NOT EXISTS quotes_booking_idx ON quotes (booking_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_customer_idx ON support_tickets (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);

INSERT INTO invoice_sequences (series, next_number) VALUES ('RCPT', 1)
ON CONFLICT (series) DO NOTHING;
INSERT INTO invoice_sequences (series, next_number) VALUES ('CN', 1)
ON CONFLICT (series) DO NOTHING;

-- Consent records keep only a hash of the IP, never the address.
ALTER TABLE consent_records ADD CONSTRAINT consent_ip_hash_len CHECK (ip_hash IS NULL OR length(ip_hash) = 64);
