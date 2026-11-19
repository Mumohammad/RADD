-- Operational columns required by the staff and dispatch slices.
ALTER TABLE bookings ADD COLUMN completion_code text;
CREATE INDEX IF NOT EXISTS bookings_completion_code_idx ON bookings (completion_code);

CREATE TABLE IF NOT EXISTS dispatcher_zones (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, zone_id)
);

-- Consent history is queryable per user.
CREATE INDEX IF NOT EXISTS consent_documents_status_idx ON consent_documents (status, kind);

-- The outbox worker uses this claim index.
CREATE INDEX IF NOT EXISTS outbox_claim_idx ON outbox_events (status, available_at, created_at);
