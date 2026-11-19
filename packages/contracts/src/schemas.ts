import { z } from 'zod';

/** Saudi mobile numbers only: +9665XXXXXXXX or 05XXXXXXXX. */
export const saudiMobileSchema = z
  .string()
  .trim()
  .regex(/^(?:\+9665\d{8}|05\d{8})$/, 'A Saudi mobile number is required');

export const phoneToE164 = (input: string): string => {
  const value = input.trim();
  return value.startsWith('+966') ? value : `+966${value.slice(1)}`;
};

export const otpRequestSchema = z.object({
  phone: saudiMobileSchema,
});

export const otpVerifySchema = z.object({
  phone: saudiMobileSchema,
  code: z.string().regex(/^\d{6}$/, 'A six digit code is required'),
  deviceId: z.string().min(8).max(128),
  appVersion: z.string().max(32).optional(),
});

export const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(12).max(200),
  totpCode: z.string().regex(/^\d{6}$/),
  deviceId: z.string().min(8).max(128),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(20),
  deviceId: z.string().min(8).max(128),
});

export const addressInputSchema = z
  .object({
    label: z.string().min(1).max(60),
    district: z.string().min(1).max(80),
    street: z.string().min(1).max(120),
    building: z.string().max(30).optional(),
    notes: z.string().max(500).optional(),
    lat: z.number().min(24.0).max(28.0).optional(),
    lng: z.number().min(41.0).max(45.0).optional(),
    accessNotes: z.string().max(500).optional(),
  })
  .refine((data) => (data.lat === undefined) === (data.lng === undefined), {
    message: 'Both coordinates are required, or neither for manual entry',
  });

export const bookingItemInputSchema = z.object({
  serviceId: z.string().uuid(),
  quantity: z.number().int().min(1).max(20).default(1),
  optionIds: z.array(z.string().uuid()).max(10).default([]),
  addOnIds: z.array(z.string().uuid()).max(20).default([]),
});

export const createBookingSchema = z.object({
  items: z.array(bookingItemInputSchema).min(1).max(5),
  addressId: z.string().uuid(),
  slotStart: z.string().datetime(),
  slotHoldId: z.string().uuid(),
  pricingHash: z.string().min(16),
  promotionCode: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
  paymentMethod: z.literal('online'),
});

export const pricingPreviewSchema = z.object({
  items: z.array(bookingItemInputSchema).min(1).max(5),
  addressId: z.string().uuid().optional(),
  promotionCode: z.string().max(40).optional(),
});

export const slotHoldSchema = z.object({
  addressId: z.string().uuid(),
  slotStart: z.string().datetime(),
  durationMinutes: z.number().int().min(30).max(480),
  zoneId: z.string().uuid().optional(),
});

export const quoteLineSchema = z.object({
  serviceId: z.string().uuid().optional(),
  descriptionAr: z.string().min(3).max(300),
  descriptionEn: z.string().max(300).optional(),
  quantity: z.number().int().min(1).max(50),
  unitHalalas: z.number().int().min(0).max(100_000_000),
  kind: z.enum(['catalog', 'custom']).default('catalog'),
});

export const createQuoteSchema = z.object({
  bookingId: z.string().uuid(),
  kind: z.enum(['quote', 'change_order']).default('quote'),
  lines: z.array(quoteLineSchema).min(1).max(30),
  validForMinutes: z.number().int().min(15).max(10_080).default(1440),
  notes: z.string().max(1000).optional(),
});

export const quoteResponseSchema = z.object({
  decision: z.enum(['accept', 'decline']),
  reason: z.string().max(500).optional(),
  contentHash: z.string().min(16),
});

export const assignSchema = z.object({
  crewId: z.string().uuid(),
  startsAt: z.string().datetime(),
  reason: z.string().max(500).optional(),
});

export const rescheduleSchema = z.object({
  slotStart: z.string().datetime(),
  slotHoldId: z.string().uuid(),
  reason: z.string().min(3).max(500),
});

export const cancelSchema = z.object({
  reason: z.string().min(3).max(500),
});

export const transitionSchema = z.object({
  to: z.string().min(2).max(40),
  reason: z.string().max(500).optional(),
});

export const refundRequestSchema = z.object({
  amountHalalas: z.number().int().min(1),
  reason: z.string().min(3).max(500),
});

export const refundApproveSchema = z.object({
  approve: z.boolean(),
  reason: z.string().min(3).max(500),
});

export const supportTicketSchema = z.object({
  bookingId: z.string().uuid().optional(),
  type: z.enum([
    'quality_complaint',
    'damage_claim',
    'refund_request',
    'privacy_request',
    'reschedule_request',
    'other',
  ]),
  subject: z.string().min(3).max(160),
  body: z.string().min(5).max(4000),
});

export const reviewSchema = z.object({
  bookingId: z.string().uuid(),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(1000).optional(),
});

export const staffTransitionSchema = z.object({
  to: z.enum(['en_route', 'arrived', 'in_progress', 'completed']),
  completionCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  note: z.string().max(500).optional(),
});

export const staffEventSchema = z.object({
  type: z.enum([
    'delay',
    'access_problem',
    'damage',
    'safety_concern',
    'unreachable_customer',
    'extra_work',
    'reschedule_request',
    'cannot_complete',
    'no_show',
    'access_refused',
  ]),
  note: z.string().min(3).max(1000),
  photoKey: z.string().max(300).optional(),
});

export const settingsUpdateSchema = z.object({
  key: z.string().min(3).max(80),
  value: z.union([z.string().max(500), z.number(), z.boolean()]),
  reason: z.string().min(3).max(500),
});

export const featureFlagSchema = z.object({
  key: z.string().min(3).max(80),
  enabled: z.boolean(),
  reason: z.string().min(3).max(500),
});

export const accountDeletionSchema = z.object({
  reason: z.string().max(500).optional(),
  confirm: z.literal(true),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type PricingPreviewInput = z.infer<typeof pricingPreviewSchema>;
export type AddressInput = z.infer<typeof addressInputSchema>;
export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;
export type StaffEventInput = z.infer<typeof staffEventSchema>;
export type SupportTicketInput = z.infer<typeof supportTicketSchema>;
export type ReviewInput = z.infer<typeof reviewSchema>;
export type QuoteResponseInput = z.infer<typeof quoteResponseSchema>;
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;
