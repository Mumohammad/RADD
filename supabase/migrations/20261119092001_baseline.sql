-- Buraidah Home Services Platform: baseline schema.
-- Forward-only. Requires PostgreSQL 16+ with PostGIS and btree_gist.
-- Supabase installs extensions in its dedicated schema. The CLI migration
-- session does not include that schema on search_path, so PostGIS types are
-- schema-qualified below.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    EXECUTE 'CREATE EXTENSION postgis WITH SCHEMA extensions';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    EXECUTE 'CREATE EXTENSION btree_gist WITH SCHEMA extensions';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') THEN
    EXECUTE 'CREATE EXTENSION pgcrypto WITH SCHEMA extensions';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table % rejects %', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Identity, roles and sessions
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text UNIQUE,
  email text UNIQUE,
  password_hash text,
  totp_secret text,
  role text NOT NULL CHECK (role IN ('customer','staff','dispatcher','finance','administrator','support')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','pending_deletion','deleted')),
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  family_id uuid NOT NULL,
  refresh_token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  last_used_at timestamptz,
  ip_hash text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id, expires_at DESC);

CREATE TABLE otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  consumed_at timestamptz,
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_challenges (phone, created_at DESC);
CREATE INDEX otp_created_idx ON otp_challenges (created_at DESC);

CREATE TABLE customer_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name_ar text,
  full_name_en text,
  preferred_language text NOT NULL DEFAULT 'ar' CHECK (preferred_language IN ('ar','en')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER customer_profiles_updated_at BEFORE UPDATE ON customer_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE staff_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  employee_code text UNIQUE NOT NULL,
  full_name_ar text NOT NULL,
  skills text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER staff_profiles_updated_at BEFORE UPDATE ON staff_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE role_permission_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission text NOT NULL,
  allowed boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission)
);

-- ---------------------------------------------------------------------------
-- Coverage, addresses and catalog
-- ---------------------------------------------------------------------------
CREATE TABLE zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_ar text NOT NULL,
  name_en text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','paused')),
  boundary extensions.geometry(Polygon, 4326) NOT NULL,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER zones_updated_at BEFORE UPDATE ON zones FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX zones_boundary_idx ON zones USING gist (boundary);

CREATE TABLE addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label text NOT NULL,
  district text NOT NULL,
  street text NOT NULL,
  building text,
  notes text,
  access_notes text,
  geom extensions.geometry(Point, 4326),
  zone_id uuid REFERENCES zones(id),
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TRIGGER addresses_updated_at BEFORE UPDATE ON addresses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX addresses_customer_idx ON addresses (customer_id) WHERE deleted_at IS NULL;
CREATE INDEX addresses_geom_idx ON addresses USING gist (geom);

CREATE TABLE service_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_ar text NOT NULL,
  name_en text,
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tax_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar text NOT NULL,
  rate_bps int NOT NULL CHECK (rate_bps >= 0 AND rate_bps <= 10000),
  mode text NOT NULL CHECK (mode IN ('exclusive','inclusive')),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  -- rate percentages require accountant confirmation (docs/compliance/REGISTER.md)
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cancellation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name_ar text NOT NULL,
  free_cancel_hours int NOT NULL,
  company_cancel_refund_bps int NOT NULL DEFAULT 10000,
  late_cancel_refund_bps int NOT NULL DEFAULT 0,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES service_categories(id),
  slug text NOT NULL UNIQUE,
  name_ar text NOT NULL,
  name_en text,
  description_ar text NOT NULL,
  description_en text,
  inclusions_ar text[] NOT NULL DEFAULT '{}',
  exclusions_ar text[] NOT NULL DEFAULT '{}',
  pricing_model text NOT NULL CHECK (pricing_model IN ('fixed','per_unit','quantity_tier','quote_required')),
  base_price_halalas int NOT NULL CHECK (base_price_halalas >= 0),
  unit_label_ar text,
  duration_minutes int NOT NULL CHECK (duration_minutes > 0),
  buffer_minutes int NOT NULL DEFAULT 30,
  prep_instructions_ar text,
  cancellation_policy_id uuid REFERENCES cancellation_policies(id),
  tax_rate_id uuid REFERENCES tax_rates(id),
  required_skill text,
  equipment text[] NOT NULL DEFAULT '{}',
  max_quantity int NOT NULL DEFAULT 20,
  requires_photo_before boolean NOT NULL DEFAULT false,
  requires_photo_after boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER services_updated_at BEFORE UPDATE ON services FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE service_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('variant','addon')),
  slug text NOT NULL,
  name_ar text NOT NULL,
  name_en text,
  price_halalas int NOT NULL DEFAULT 0 CHECK (price_halalas >= 0),
  price_delta_halalas int NOT NULL DEFAULT 0,
  duration_delta_minutes int NOT NULL DEFAULT 0,
  sort int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (service_id, slug)
);

CREATE TABLE service_zones (
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  zone_id uuid NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  PRIMARY KEY (service_id, zone_id)
);

CREATE TABLE price_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('tier','surcharge','minimum')),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  config jsonb NOT NULL,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (service_id, kind, version)
);
CREATE TRIGGER price_rules_updated_at BEFORE UPDATE ON price_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE calendar_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('holiday','ramadan_hours','blackout','weekend')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Crews, availability and assignment
-- ---------------------------------------------------------------------------
CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plate text NOT NULL UNIQUE,
  model text,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE crews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_ar text NOT NULL,
  zone_id uuid NOT NULL REFERENCES zones(id),
  vehicle_id uuid REFERENCES vehicles(id),
  skills text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER crews_updated_at BEFORE UPDATE ON crews FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE crew_members (
  crew_id uuid NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (crew_id, staff_id)
);

CREATE TABLE availability_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crew_id uuid NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','blocked')),
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  EXCLUDE USING gist (crew_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);
CREATE INDEX availability_slots_start_idx ON availability_slots (starts_at);

CREATE TABLE staff_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL,
  crew_id uuid NOT NULL REFERENCES crews(id),
  staff_id uuid NOT NULL REFERENCES users(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled','completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  EXCLUDE USING gist (crew_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status = 'active')
);
CREATE INDEX staff_assignments_booking_idx ON staff_assignments (booking_id);
CREATE INDEX staff_assignments_staff_idx ON staff_assignments (staff_id, starts_at);

CREATE TABLE slot_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users(id),
  zone_id uuid NOT NULL REFERENCES zones(id),
  slot_start timestamptz NOT NULL,
  slot_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','released','expired','converted')),
  expires_at timestamptz NOT NULL,
  booking_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (slot_end > slot_start),
  -- ADR-007: one active hold wins per zone window; expired rows are released on insert.
  EXCLUDE USING gist (zone_id WITH =, tstzrange(slot_start, slot_end) WITH &&) WHERE (status = 'active')
);
CREATE INDEX slot_holds_customer_idx ON slot_holds (customer_id, status);

-- ---------------------------------------------------------------------------
-- Bookings
-- ---------------------------------------------------------------------------
CREATE TABLE promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('percent','fixed')),
  value_bps int,
  value_halalas int,
  min_subtotal_halalas int NOT NULL DEFAULT 0,
  max_discount_halalas int,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  max_uses int,
  uses int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','quote_requested','awaiting_payment','confirmed','assigned','en_route','arrived',
    'in_progress','completed','cancelled_by_customer','cancelled_by_company','payment_failed',
    'quote_declined','issue_reported','refund_pending','refunded'
  )),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  subtotal_halalas int NOT NULL DEFAULT 0 CHECK (subtotal_halalas >= 0),
  discount_halalas int NOT NULL DEFAULT 0 CHECK (discount_halalas >= 0),
  tax_halalas int NOT NULL DEFAULT 0 CHECK (tax_halalas >= 0),
  total_halalas int NOT NULL DEFAULT 0 CHECK (total_halalas >= 0),
  address_id uuid REFERENCES addresses(id),
  zone_id uuid REFERENCES zones(id),
  slot_start timestamptz NOT NULL,
  slot_end timestamptz NOT NULL,
  duration_minutes int NOT NULL,
  promotion_id uuid REFERENCES promotions(id),
  pricing_hash text NOT NULL,
  client_request_id text NOT NULL,
  payment_terms_approved boolean NOT NULL DEFAULT false,
  cancellation_policy_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  cancelled_at timestamptz,
  UNIQUE (customer_id, client_request_id)
);
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE staff_assignments ADD CONSTRAINT staff_assignments_booking_fk
  FOREIGN KEY (booking_id) REFERENCES bookings(id);
ALTER TABLE slot_holds ADD CONSTRAINT slot_holds_booking_fk
  FOREIGN KEY (booking_id) REFERENCES bookings(id);
CREATE INDEX staff_assignments_booking_idx_uniq ON staff_assignments (booking_id, status);
CREATE INDEX bookings_customer_idx ON bookings (customer_id, created_at DESC);
CREATE INDEX bookings_status_idx ON bookings (status, slot_start);
CREATE INDEX bookings_slot_idx ON bookings (slot_start, slot_end);

CREATE TABLE booking_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES services(id),
  kind text NOT NULL DEFAULT 'service' CHECK (kind IN ('service','addon','surcharge','minimum','quote')),
  description_ar text NOT NULL,
  description_en text,
  quantity int NOT NULL CHECK (quantity > 0),
  unit_price_halalas int NOT NULL CHECK (unit_price_halalas >= 0),
  line_total_halalas int NOT NULL CHECK (line_total_halalas >= 0),
  tax_bps int NOT NULL DEFAULT 0,
  option_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  addon_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort int NOT NULL DEFAULT 0
);
CREATE INDEX booking_items_booking_idx ON booking_items (booking_id);

CREATE TABLE booking_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  geom extensions.geometry(Point, 4326),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER booking_addresses_immutable BEFORE UPDATE OR DELETE ON booking_addresses
FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TABLE booking_promotions (
  booking_id uuid PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  promotion_id uuid NOT NULL REFERENCES promotions(id),
  code text NOT NULL,
  discount_halalas int NOT NULL CHECK (discount_halalas >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE state_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  actor_user_id uuid REFERENCES users(id),
  actor_role text NOT NULL,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX state_transitions_entity_idx ON state_transitions (entity_type, entity_id, created_at);
CREATE TRIGGER state_transitions_append_only BEFORE UPDATE OR DELETE ON state_transitions
FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TABLE quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  kind text NOT NULL DEFAULT 'quote' CHECK (kind IN ('quote','change_order')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined','expired','withdrawn')),
  quote_number text NOT NULL UNIQUE,
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  subtotal_halalas int NOT NULL DEFAULT 0 CHECK (subtotal_halalas >= 0),
  discount_halalas int NOT NULL DEFAULT 0 CHECK (discount_halalas >= 0),
  tax_halalas int NOT NULL DEFAULT 0 CHECK (tax_halalas >= 0),
  total_halalas int NOT NULL DEFAULT 0 CHECK (total_halalas >= 0),
  content_hash text NOT NULL,
  version int NOT NULL DEFAULT 1,
  valid_until timestamptz NOT NULL,
  sent_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES users(id),
  accepted_content_hash text,
  declined_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id),
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER quotes_updated_at BEFORE UPDATE ON quotes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE quote_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  service_id uuid REFERENCES services(id),
  kind text NOT NULL DEFAULT 'catalog' CHECK (kind IN ('catalog','custom')),
  description_ar text NOT NULL,
  description_en text,
  quantity int NOT NULL CHECK (quantity > 0),
  unit_halalas int NOT NULL CHECK (unit_halalas >= 0),
  line_total_halalas int NOT NULL CHECK (line_total_halalas >= 0),
  sort int NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- Job execution
-- ---------------------------------------------------------------------------
CREATE TABLE job_checklists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  label_ar text NOT NULL,
  phase text NOT NULL DEFAULT 'before' CHECK (phase IN ('before','after')),
  photo_required boolean NOT NULL DEFAULT false,
  done boolean NOT NULL DEFAULT false,
  done_by uuid REFERENCES users(id),
  done_at timestamptz,
  sort int NOT NULL DEFAULT 0,
  UNIQUE (booking_id, item_key)
);

CREATE TABLE job_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  phase text NOT NULL CHECK (phase IN ('before','after','damage')),
  storage_key text NOT NULL,
  content_type text NOT NULL,
  size_bytes int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  scan_status text NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','infected')),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_photos_booking_idx ON job_photos (booking_id, scan_status);

CREATE TABLE job_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL CHECK (type IN (
    'delay','access_problem','damage','safety_concern','unreachable_customer','extra_work',
    'reschedule_request','cannot_complete','no_show','access_refused'
  )),
  note text NOT NULL,
  photo_key text,
  contact_attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_events_booking_idx ON job_events (booking_id, created_at DESC);

CREATE TABLE personal_data_access_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES users(id),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  field text NOT NULL,
  purpose text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER personal_data_access_logs_append_only BEFORE UPDATE OR DELETE ON personal_data_access_logs
FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ---------------------------------------------------------------------------
-- Payment, ledger, refunds, invoices
-- ---------------------------------------------------------------------------
CREATE TABLE payment_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  amount_halalas int NOT NULL CHECK (amount_halalas >= 0),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','requires_action','captured','failed','expired','cancelled','review_required'
  )),
  provider text NOT NULL,
  provider_intent_id text UNIQUE,
  checkout_url text,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER payment_intents_updated_at BEFORE UPDATE ON payment_intents FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE UNIQUE INDEX payment_intents_one_open_idx ON payment_intents (booking_id)
  WHERE status IN ('pending','requires_action');
CREATE INDEX payment_intents_open_idx ON payment_intents (status, expires_at);

CREATE TABLE payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id uuid NOT NULL REFERENCES payment_intents(id) ON DELETE CASCADE,
  provider_reference text,
  status text NOT NULL,
  amount_halalas int NOT NULL,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  provider_event_id text NOT NULL,
  intent_id uuid REFERENCES payment_intents(id),
  type text NOT NULL,
  amount_halalas int,
  currency text,
  signature_verified boolean NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_at timestamptz,
  outcome text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_event_id)
);
-- Payment events are append-only in content; only processing metadata may be attached once.
CREATE OR REPLACE FUNCTION protect_payment_event() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment_events rejects DELETE';
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.provider_event_id IS DISTINCT FROM OLD.provider_event_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.amount_halalas IS DISTINCT FROM OLD.amount_halalas
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.signature_verified IS DISTINCT FROM OLD.signature_verified
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'payment_events content is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payment_events_protect BEFORE UPDATE OR DELETE ON payment_events
FOR EACH ROW EXECUTE FUNCTION protect_payment_event();

CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  intent_id uuid REFERENCES payment_intents(id),
  refund_id uuid,
  kind text NOT NULL CHECK (kind IN ('capture','refund','adjustment','complimentary')),
  amount_halalas int NOT NULL,
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  provider_reference text,
  note text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_booking_idx ON ledger_entries (booking_id, created_at);
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  payment_intent_id uuid NOT NULL REFERENCES payment_intents(id),
  amount_halalas int NOT NULL CHECK (amount_halalas > 0),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested','approved','processing','completed','failed','rejected','cancelled'
  )),
  reason text NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  provider_refund_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK (approved_by IS NULL OR approved_by <> requested_by)
);
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_refund_fk FOREIGN KEY (refund_id) REFERENCES refunds(id);
CREATE TRIGGER refunds_updated_at BEFORE UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX refunds_booking_idx ON refunds (booking_id, created_at DESC);

CREATE TABLE invoice_sequences (
  series text PRIMARY KEY,
  next_number int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  payment_intent_id uuid REFERENCES payment_intents(id),
  series text NOT NULL,
  number text NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'receipt' CHECK (kind IN ('receipt','credit_note')),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','void')),
  subtotal_halalas int NOT NULL,
  discount_halalas int NOT NULL DEFAULT 0,
  tax_halalas int NOT NULL DEFAULT 0,
  total_halalas int NOT NULL,
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency = 'SAR'),
  buyer_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  seller_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  line_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  related_invoice_id uuid REFERENCES invoices(id),
  refund_id uuid REFERENCES refunds(id),
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON invoices
FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE INDEX invoices_booking_idx ON invoices (booking_id);

CREATE TABLE reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  matched int NOT NULL DEFAULT 0,
  mismatched int NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '[]'::jsonb
);

-- ---------------------------------------------------------------------------
-- Support, reviews, notifications, consent
-- ---------------------------------------------------------------------------
CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number text NOT NULL UNIQUE,
  booking_id uuid REFERENCES bookings(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  type text NOT NULL CHECK (type IN (
    'quality_complaint','damage_claim','refund_request','privacy_request',
    'reschedule_request','other'
  )),
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending_customer','resolved','closed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  first_response_due_at timestamptz NOT NULL,
  first_responded_at timestamptz,
  is_sample boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER support_tickets_updated_at BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','rejected')),
  moderated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  push_enabled boolean NOT NULL DEFAULT true,
  sms_fallback_enabled boolean NOT NULL DEFAULT true,
  marketing_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL CHECK (channel IN ('push','sms')),
  template_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  critical boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed','fallback')),
  provider_reference text,
  attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE consent_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('privacy','terms','cancellation')),
  version text NOT NULL,
  title_ar text NOT NULL,
  body_ar text NOT NULL,
  title_en text,
  body_en text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','superseded')),
  effective_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, version)
);

CREATE TABLE consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES consent_documents(id),
  document_version text NOT NULL,
  channel text NOT NULL,
  app_version text,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_hash text
);
CREATE INDEX consent_records_user_idx ON consent_records (user_id, accepted_at DESC);

CREATE TABLE data_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','blocked','scheduled','completed','cancelled')),
  reason text,
  block_reason text,
  scheduled_for timestamptz,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Control plane, audit, idempotency, outbox
-- ---------------------------------------------------------------------------
CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description_ar text,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);

CREATE TABLE feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  description_ar text,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id),
  actor_role text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id text,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TABLE idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  endpoint text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response_status int NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  UNIQUE (user_id, endpoint, key)
);

CREATE TABLE outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','processed','failed')),
  attempts int NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_idx ON outbox_events (status, available_at);

CREATE TABLE dead_letter_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_event_id uuid,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Business guards
-- ---------------------------------------------------------------------------
-- No crew assignment before payment is captured or approved terms exist (MVP-062).
CREATE OR REPLACE FUNCTION guard_assignment_payment() RETURNS trigger AS $$
DECLARE
  booking_status text;
  terms boolean;
BEGIN
  SELECT b.status, b.payment_terms_approved INTO booking_status, terms
    FROM bookings b WHERE b.id = NEW.booking_id;
  IF booking_status IS NULL THEN
    RAISE EXCEPTION 'booking % does not exist', NEW.booking_id;
  END IF;
  IF booking_status NOT IN ('confirmed','assigned','issue_reported') AND NOT terms THEN
    RAISE EXCEPTION 'booking % is % and cannot be assigned before payment is confirmed', NEW.booking_id, booking_status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER staff_assignments_payment_guard BEFORE INSERT ON staff_assignments
FOR EACH ROW EXECUTE FUNCTION guard_assignment_payment();

-- Financial tables are append-only and the audit log cannot be edited by the API role.
REVOKE UPDATE, DELETE ON audit_logs, ledger_entries, payment_events FROM PUBLIC;

-- Seed label invariant: any seeded row must be marked is_sample where that column exists.
CREATE OR REPLACE FUNCTION record_audit(
  p_actor uuid, p_role text, p_action text, p_entity_type text, p_entity_id uuid,
  p_metadata jsonb DEFAULT '{}'::jsonb, p_request_id text DEFAULT NULL, p_ip_hash text DEFAULT NULL
) RETURNS uuid AS $$
DECLARE new_id uuid;
BEGIN
  INSERT INTO audit_logs (actor_user_id, actor_role, action, entity_type, entity_id, metadata, request_id, ip_hash)
  VALUES (p_actor, p_role, p_action, p_entity_type, p_entity_id, p_metadata, p_request_id, p_ip_hash)
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$ LANGUAGE plpgsql;
