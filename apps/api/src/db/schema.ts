import type { ColumnType, Generated } from 'kysely';

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type NullableTimestamp = ColumnType<
  Date | null,
  Date | string | null | undefined,
  Date | string | null
>;
type Json = ColumnType<
  Record<string, unknown>,
  Record<string, unknown> | string,
  Record<string, unknown> | string
>;

export interface UsersTable {
  id: Generated<string>;
  phone: string | null;
  email: string | null;
  password_hash: string | null;
  totp_secret: string | null;
  role: 'customer' | 'staff' | 'dispatcher' | 'finance' | 'administrator' | 'support';
  status: 'active' | 'suspended' | 'pending_deletion' | 'deleted';
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: NullableTimestamp;
}

export interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  device_id: string;
  family_id: string;
  refresh_token_hash: string;
  expires_at: Timestamp;
  revoked_at: NullableTimestamp;
  revoked_reason: string | null;
  last_used_at: NullableTimestamp;
  ip_hash: string | null;
  user_agent: string | null;
  created_at: Timestamp;
}

export interface OtpChallengesTable {
  id: Generated<string>;
  phone: string;
  code_hash: string;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  consumed_at: NullableTimestamp;
  expires_at: Timestamp;
  last_sent_at: Timestamp;
  created_at: Timestamp;
}

export interface CustomerProfilesTable {
  user_id: string;
  full_name_ar: string | null;
  full_name_en: string | null;
  preferred_language: Generated<'ar' | 'en'>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface StaffProfilesTable {
  user_id: string;
  employee_code: string;
  full_name_ar: string;
  skills: Generated<string[]>;
  active: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AddressesTable {
  id: Generated<string>;
  customer_id: string;
  label: string;
  district: string;
  street: string;
  building: string | null;
  notes: string | null;
  access_notes: string | null;
  zone_id: string | null;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: NullableTimestamp;
}

export interface ZonesTable {
  id: Generated<string>;
  slug: string;
  name_ar: string;
  name_en: string | null;
  status: Generated<'draft' | 'published' | 'paused'>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ServiceCategoriesTable {
  id: Generated<string>;
  slug: string;
  name_ar: string;
  name_en: string | null;
  sort: Generated<number>;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TaxRatesTable {
  id: Generated<string>;
  name_ar: string;
  rate_bps: number;
  mode: 'exclusive' | 'inclusive';
  effective_from: Timestamp;
  effective_to: NullableTimestamp;
  status: Generated<'draft' | 'published'>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface CancellationPoliciesTable {
  id: Generated<string>;
  slug: string;
  name_ar: string;
  free_cancel_hours: number;
  company_cancel_refund_bps: Generated<number>;
  late_cancel_refund_bps: Generated<number>;
  config: Json;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface ServicesTable {
  id: Generated<string>;
  category_id: string;
  slug: string;
  name_ar: string;
  name_en: string | null;
  description_ar: string;
  description_en: string | null;
  inclusions_ar: Generated<string[]>;
  exclusions_ar: Generated<string[]>;
  pricing_model: 'fixed' | 'per_unit' | 'quantity_tier' | 'quote_required';
  base_price_halalas: number;
  unit_label_ar: string | null;
  duration_minutes: number;
  buffer_minutes: Generated<number>;
  prep_instructions_ar: string | null;
  cancellation_policy_id: string | null;
  tax_rate_id: string | null;
  required_skill: string | null;
  equipment: Generated<string[]>;
  max_quantity: Generated<number>;
  requires_photo_before: Generated<boolean>;
  requires_photo_after: Generated<boolean>;
  status: Generated<'draft' | 'published' | 'archived'>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ServiceOptionsTable {
  id: Generated<string>;
  service_id: string;
  kind: 'variant' | 'addon';
  slug: string;
  name_ar: string;
  name_en: string | null;
  price_halalas: Generated<number>;
  price_delta_halalas: Generated<number>;
  duration_delta_minutes: Generated<number>;
  sort: Generated<number>;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface ServiceZonesTable {
  service_id: string;
  zone_id: string;
}

export interface PriceRulesTable {
  id: Generated<string>;
  service_id: string;
  kind: 'tier' | 'surcharge' | 'minimum';
  effective_from: Timestamp;
  effective_to: NullableTimestamp;
  version: Generated<number>;
  status: Generated<'draft' | 'published' | 'archived'>;
  config: Json;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CalendarExceptionsTable {
  id: Generated<string>;
  day: ColumnType<string, string, string>;
  kind: 'holiday' | 'ramadan_hours' | 'blackout' | 'weekend';
  config: Json;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface VehiclesTable {
  id: Generated<string>;
  plate: string;
  model: string | null;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface CrewsTable {
  id: Generated<string>;
  name_ar: string;
  zone_id: string;
  vehicle_id: string | null;
  skills: Generated<string[]>;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CrewMembersTable {
  crew_id: string;
  staff_id: string;
  created_at: Timestamp;
}

export interface AvailabilitySlotsTable {
  id: Generated<string>;
  crew_id: string;
  starts_at: Timestamp;
  ends_at: Timestamp;
  status: Generated<'open' | 'blocked'>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface StaffAssignmentsTable {
  id: Generated<string>;
  booking_id: string;
  crew_id: string;
  staff_id: string;
  starts_at: Timestamp;
  ends_at: Timestamp;
  status: Generated<'active' | 'cancelled' | 'completed'>;
  created_at: Timestamp;
}

export interface SlotHoldsTable {
  id: Generated<string>;
  customer_id: string;
  zone_id: string;
  slot_start: Timestamp;
  slot_end: Timestamp;
  status: Generated<'active' | 'released' | 'expired' | 'converted'>;
  expires_at: Timestamp;
  booking_id: string | null;
  created_at: Timestamp;
}

export interface PromotionsTable {
  id: Generated<string>;
  code: string;
  kind: 'percent' | 'fixed';
  value_bps: number | null;
  value_halalas: number | null;
  min_subtotal_halalas: Generated<number>;
  max_discount_halalas: number | null;
  starts_at: Timestamp;
  ends_at: Timestamp;
  max_uses: number | null;
  uses: Generated<number>;
  active: Generated<boolean>;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
}

export interface BookingsTable {
  id: Generated<string>;
  booking_number: string;
  customer_id: string;
  status: import('@buraidah/contracts').BookingState;
  currency: Generated<'SAR'>;
  subtotal_halalas: number;
  discount_halalas: number;
  tax_halalas: number;
  total_halalas: number;
  address_id: string | null;
  zone_id: string | null;
  slot_start: Timestamp;
  slot_end: Timestamp;
  duration_minutes: number;
  promotion_id: string | null;
  pricing_hash: string;
  client_request_id: string;
  payment_terms_approved: Generated<boolean>;
  cancellation_policy_snapshot: Json;
  notes: string | null;
  completion_code: string | null;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
  completed_at: NullableTimestamp;
  cancelled_at: NullableTimestamp;
}

export interface BookingItemsTable {
  id: Generated<string>;
  booking_id: string;
  service_id: string;
  kind: 'service' | 'addon' | 'surcharge' | 'minimum' | 'quote';
  description_ar: string;
  description_en: string | null;
  quantity: number;
  unit_price_halalas: number;
  line_total_halalas: number;
  tax_bps: Generated<number>;
  option_snapshot: Json;
  addon_snapshot: Json;
  sort: Generated<number>;
}

export interface BookingAddressesTable {
  id: Generated<string>;
  booking_id: string;
  snapshot: Json;
  created_at: Timestamp;
}

export interface BookingPromotionsTable {
  booking_id: string;
  promotion_id: string;
  code: string;
  discount_halalas: number;
  created_at: Timestamp;
}

export interface StateTransitionsTable {
  id: Generated<string>;
  entity_type: string;
  entity_id: string;
  from_state: string;
  to_state: string;
  actor_user_id: string | null;
  actor_role: string;
  reason: string | null;
  metadata: Json;
  created_at: Timestamp;
}

export interface QuotesTable {
  id: Generated<string>;
  booking_id: string;
  kind: 'quote' | 'change_order';
  status: 'draft' | 'sent' | 'accepted' | 'declined' | 'expired' | 'withdrawn';
  quote_number: string;
  currency: Generated<'SAR'>;
  subtotal_halalas: number;
  discount_halalas: number;
  tax_halalas: number;
  total_halalas: number;
  content_hash: string;
  version: Generated<number>;
  valid_until: Timestamp;
  sent_at: NullableTimestamp;
  accepted_at: NullableTimestamp;
  accepted_by: string | null;
  accepted_content_hash: string | null;
  declined_at: NullableTimestamp;
  created_by: string;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface QuoteItemsTable {
  id: Generated<string>;
  quote_id: string;
  service_id: string | null;
  kind: 'catalog' | 'custom';
  description_ar: string;
  description_en: string | null;
  quantity: number;
  unit_halalas: number;
  line_total_halalas: number;
  sort: Generated<number>;
}

export interface JobChecklistsTable {
  id: Generated<string>;
  booking_id: string;
  item_key: string;
  label_ar: string;
  phase: 'before' | 'after';
  photo_required: Generated<boolean>;
  done: Generated<boolean>;
  done_by: string | null;
  done_at: NullableTimestamp;
  sort: Generated<number>;
}

export interface JobPhotosTable {
  id: Generated<string>;
  booking_id: string;
  phase: 'before' | 'after' | 'damage';
  storage_key: string;
  content_type: string;
  size_bytes: number;
  scan_status: Generated<'pending' | 'clean' | 'infected'>;
  uploaded_by: string;
  created_at: Timestamp;
}

export interface JobEventsTable {
  id: Generated<string>;
  booking_id: string;
  staff_id: string;
  type: string;
  note: string;
  photo_key: string | null;
  contact_attempts: Generated<number>;
  created_at: Timestamp;
}

export interface PersonalDataAccessLogsTable {
  id: Generated<string>;
  actor_user_id: string;
  booking_id: string;
  field: string;
  purpose: string;
  created_at: Timestamp;
}

export interface PaymentIntentsTable {
  id: Generated<string>;
  booking_id: string;
  amount_halalas: number;
  currency: Generated<'SAR'>;
  status:
    | 'pending'
    | 'requires_action'
    | 'captured'
    | 'failed'
    | 'expired'
    | 'cancelled'
    | 'review_required';
  provider: string;
  provider_intent_id: string | null;
  checkout_url: string | null;
  attempts: Generated<number>;
  expires_at: Timestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PaymentAttemptsTable {
  id: Generated<string>;
  intent_id: string;
  provider_reference: string | null;
  status: string;
  amount_halalas: number;
  error_code: string | null;
  created_at: Timestamp;
}

export interface PaymentEventsTable {
  id: Generated<string>;
  provider: string;
  provider_event_id: string;
  intent_id: string | null;
  type: string;
  amount_halalas: number | null;
  currency: string | null;
  signature_verified: boolean;
  payload: Json;
  processed_at: NullableTimestamp;
  outcome: string | null;
  created_at: Timestamp;
}

export interface LedgerEntriesTable {
  id: Generated<string>;
  booking_id: string;
  intent_id: string | null;
  refund_id: string | null;
  kind: 'capture' | 'refund' | 'adjustment' | 'complimentary';
  amount_halalas: number;
  currency: Generated<'SAR'>;
  provider_reference: string | null;
  note: string | null;
  created_by: string | null;
  created_at: Timestamp;
}

export interface RefundsTable {
  id: Generated<string>;
  booking_id: string;
  payment_intent_id: string;
  amount_halalas: number;
  currency: Generated<'SAR'>;
  status:
    'requested' | 'approved' | 'processing' | 'completed' | 'failed' | 'rejected' | 'cancelled';
  reason: string;
  requested_by: string;
  approved_by: string | null;
  provider_refund_id: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
  completed_at: NullableTimestamp;
}

export interface InvoiceSequencesTable {
  series: string;
  next_number: Generated<number>;
  updated_at: Timestamp;
}

export interface InvoicesTable {
  id: Generated<string>;
  booking_id: string;
  payment_intent_id: string | null;
  series: string;
  number: string;
  kind: 'receipt' | 'credit_note';
  status: Generated<'issued' | 'void'>;
  subtotal_halalas: number;
  discount_halalas: Generated<number>;
  tax_halalas: Generated<number>;
  total_halalas: number;
  currency: Generated<'SAR'>;
  buyer_snapshot: Json;
  seller_snapshot: Json;
  line_snapshot: Json;
  related_invoice_id: string | null;
  refund_id: string | null;
  issued_at: Timestamp;
  created_at: Timestamp;
}

export interface ReconciliationRunsTable {
  id: Generated<string>;
  started_at: Timestamp;
  finished_at: NullableTimestamp;
  status: Generated<'running' | 'completed' | 'failed'>;
  matched: Generated<number>;
  mismatched: Generated<number>;
  details: Json;
}

export interface SupportTicketsTable {
  id: Generated<string>;
  ticket_number: string;
  booking_id: string | null;
  customer_id: string;
  type:
    | 'quality_complaint'
    | 'damage_claim'
    | 'refund_request'
    | 'privacy_request'
    | 'reschedule_request'
    | 'other';
  subject: string;
  body: string;
  status: Generated<'open' | 'pending_customer' | 'resolved' | 'closed'>;
  priority: Generated<'low' | 'normal' | 'high' | 'urgent'>;
  first_response_due_at: Timestamp;
  first_responded_at: NullableTimestamp;
  is_sample: Generated<boolean>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TicketMessagesTable {
  id: Generated<string>;
  ticket_id: string;
  author_id: string;
  body: string;
  created_at: Timestamp;
}

export interface ReviewsTable {
  id: Generated<string>;
  booking_id: string;
  customer_id: string;
  rating: number;
  comment: string | null;
  status: Generated<'pending' | 'published' | 'rejected'>;
  moderated_by: string | null;
  created_at: Timestamp;
}

export interface NotificationPreferencesTable {
  user_id: string;
  push_enabled: Generated<boolean>;
  sms_fallback_enabled: Generated<boolean>;
  marketing_enabled: Generated<boolean>;
  updated_at: Timestamp;
}

export interface NotificationsTable {
  id: Generated<string>;
  user_id: string;
  channel: 'push' | 'sms';
  template_key: string;
  payload: Json;
  critical: Generated<boolean>;
  status: Generated<'queued' | 'sent' | 'failed' | 'fallback'>;
  provider_reference: string | null;
  attempts: Generated<number>;
  outbox_event_id: string | null;
  last_error: string | null;
  created_at: Timestamp;
  sent_at: NullableTimestamp;
}

export interface ConsentDocumentsTable {
  id: Generated<string>;
  kind: 'privacy' | 'terms' | 'cancellation';
  version: string;
  title_ar: string;
  body_ar: string;
  title_en: string | null;
  body_en: string | null;
  status: Generated<'draft' | 'approved' | 'superseded'>;
  effective_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface ConsentRecordsTable {
  id: Generated<string>;
  user_id: string;
  document_id: string;
  document_version: string;
  channel: string;
  app_version: string | null;
  accepted_at: Timestamp;
  ip_hash: string | null;
}

export interface DataDeletionRequestsTable {
  id: Generated<string>;
  user_id: string;
  status: Generated<'requested' | 'blocked' | 'scheduled' | 'completed' | 'cancelled'>;
  reason: string | null;
  block_reason: string | null;
  scheduled_for: NullableTimestamp;
  processed_at: NullableTimestamp;
  created_at: Timestamp;
}

export interface SystemSettingsTable {
  key: string;
  value: ColumnType<
    unknown,
    string | Record<string, unknown> | boolean | number,
    string | Record<string, unknown>
  >;
  description_ar: string | null;
  updated_by: string | null;
  updated_at: Timestamp;
  version: Generated<number>;
}

export interface FeatureFlagsTable {
  key: string;
  enabled: boolean;
  description_ar: string | null;
  updated_by: string | null;
  updated_at: Timestamp;
  version: Generated<number>;
}

export interface AuditLogsTable {
  id: Generated<string>;
  actor_user_id: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Json;
  request_id: string | null;
  ip_hash: string | null;
  created_at: Timestamp;
}

export interface IdempotencyKeysTable {
  id: Generated<string>;
  user_id: string;
  endpoint: string;
  key: string;
  request_hash: string;
  response_status: number;
  response_body: Json;
  created_at: Timestamp;
  expires_at: Timestamp;
}

export interface OutboxEventsTable {
  id: Generated<string>;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Json;
  dedupe_key: string;
  status: Generated<'pending' | 'processing' | 'processed' | 'failed'>;
  attempts: Generated<number>;
  available_at: Timestamp;
  processed_at: NullableTimestamp;
  last_error: string | null;
  created_at: Timestamp;
}

export interface DispatcherZonesTable {
  user_id: string;
  zone_id: string;
  created_at: Timestamp;
}

export interface DeadLetterEventsTable {
  id: Generated<string>;
  outbox_event_id: string | null;
  event_type: string;
  payload: Json;
  error: string | null;
  created_at: Timestamp;
}

export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
  otp_challenges: OtpChallengesTable;
  customer_profiles: CustomerProfilesTable;
  staff_profiles: StaffProfilesTable;
  addresses: AddressesTable;
  zones: ZonesTable;
  service_categories: ServiceCategoriesTable;
  tax_rates: TaxRatesTable;
  cancellation_policies: CancellationPoliciesTable;
  services: ServicesTable;
  service_options: ServiceOptionsTable;
  service_zones: ServiceZonesTable;
  price_rules: PriceRulesTable;
  calendar_exceptions: CalendarExceptionsTable;
  vehicles: VehiclesTable;
  crews: CrewsTable;
  crew_members: CrewMembersTable;
  availability_slots: AvailabilitySlotsTable;
  staff_assignments: StaffAssignmentsTable;
  slot_holds: SlotHoldsTable;
  promotions: PromotionsTable;
  bookings: BookingsTable;
  booking_items: BookingItemsTable;
  booking_addresses: BookingAddressesTable;
  booking_promotions: BookingPromotionsTable;
  state_transitions: StateTransitionsTable;
  quotes: QuotesTable;
  quote_items: QuoteItemsTable;
  job_checklists: JobChecklistsTable;
  job_photos: JobPhotosTable;
  job_events: JobEventsTable;
  personal_data_access_logs: PersonalDataAccessLogsTable;
  payment_intents: PaymentIntentsTable;
  payment_attempts: PaymentAttemptsTable;
  payment_events: PaymentEventsTable;
  ledger_entries: LedgerEntriesTable;
  refunds: RefundsTable;
  invoice_sequences: InvoiceSequencesTable;
  invoices: InvoicesTable;
  reconciliation_runs: ReconciliationRunsTable;
  support_tickets: SupportTicketsTable;
  ticket_messages: TicketMessagesTable;
  reviews: ReviewsTable;
  notification_preferences: NotificationPreferencesTable;
  notifications: NotificationsTable;
  consent_documents: ConsentDocumentsTable;
  consent_records: ConsentRecordsTable;
  data_deletion_requests: DataDeletionRequestsTable;
  system_settings: SystemSettingsTable;
  feature_flags: FeatureFlagsTable;
  audit_logs: AuditLogsTable;
  idempotency_keys: IdempotencyKeysTable;
  outbox_events: OutboxEventsTable;
  dead_letter_events: DeadLetterEventsTable;
  dispatcher_zones: DispatcherZonesTable;
}

export type Db = import('kysely').Kysely<Database>;
