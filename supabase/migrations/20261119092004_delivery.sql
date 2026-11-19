-- Delivery bookkeeping for the outbox worker.
-- The outbox remains the source of truth; notifications are per-recipient
-- delivery attempts. The partial unique index makes worker retries idempotent.
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS outbox_event_id uuid
  REFERENCES outbox_events(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS last_error text;

CREATE UNIQUE INDEX IF NOT EXISTS notifications_outbox_recipient_idx
  ON notifications (outbox_event_id, user_id, channel)
  WHERE outbox_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS notifications_status_idx ON notifications (status, created_at);
