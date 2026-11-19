import type { z } from 'zod';
import {
  adminLoginSchema,
  otpRequestSchema,
  otpVerifySchema,
  refreshSchema,
} from '@buraidah/contracts';

export type OtpRequestInput = z.infer<typeof otpRequestSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;

export { adminLoginSchema, otpRequestSchema, otpVerifySchema, refreshSchema };
