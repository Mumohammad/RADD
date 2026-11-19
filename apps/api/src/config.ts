import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (existsSync(candidate)) {
    loadDotenv({ path: candidate });
    break;
  }
}

const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((value) => (typeof value === 'boolean' ? value : value === 'true'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  APP_BASE_URL: z.string().default('http://localhost:4000'),
  ADMIN_ORIGIN: z.string().default('http://localhost:3001'),
  STAFF_ORIGIN: z.string().default('http://localhost:3002'),
  DATABASE_URL: z
    .string()
    .default('postgres://buraidah:buraidah_local_only@localhost:5432/buraidah'),
  DATABASE_SSL: booleanish.default(false),
  DATABASE_SSL_CA: z.string().default(''),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  JWT_ACCESS_SECRET: z.string().min(16).default('replace-with-local-development-only-secret'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
  OTP_TTL_SECONDS: z.coerce.number().int().default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().default(60),
  OTP_HOURLY_BUDGET: z.coerce.number().int().default(200),
  OTP_LOG_ADAPTER: booleanish.default(true),
  OTP_ALLOWLIST: z.string().default(''),
  CORS_EXTRA_ORIGINS: z.string().default(''),
  ENABLE_API_DOCS: booleanish.default(true),
  METRICS_TOKEN: z.string().default(''),
  PAYMENT_PROVIDER: z.enum(['demo']).default('demo'),
  DEMO_WEBHOOK_SECRET: z.string().min(8).default('dev-only-demo-webhook-secret'),
  DEMO_CHECKOUT_BASE_URL: z.string().default('http://localhost:3001/demo/checkout'),
  PAYMENT_INTENT_TTL_MINUTES: z.coerce.number().int().default(30),
  RECONCILE_AFTER_MINUTES: z.coerce.number().int().default(15),
  STORAGE_DRIVER: z.enum(['s3', 'disabled']).default('s3'),
  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_REGION: z.string().default('me-central-1'),
  S3_BUCKET: z.string().default('buraidah-local'),
  S3_ACCESS_KEY: z.string().default(''),
  S3_SECRET_KEY: z.string().default(''),
  S3_FORCE_PATH_STYLE: booleanish.default(true),
  S3_SSE: z.enum(['AES256', 'aws:kms', 'none']).default('AES256'),
  S3_KMS_KEY_ID: z.string().default(''),
  PHOTO_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  MALWARE_SCAN_REQUIRED: booleanish.default(true),
  MALWARE_SCAN_HOST: z.string().default(''),
  MALWARE_SCAN_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  NOTIFICATION_PUSH_ADAPTER: z.enum(['log', 'http']).default('log'),
  NOTIFICATION_GATEWAY_URL: z.string().default(''),
  NOTIFICATION_GATEWAY_SECRET: z.string().default(''),
  NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  NOTIFICATION_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(2_000),
  NOTIFICATION_VISIBILITY_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(4100),
  METRICS_ENABLED: booleanish.default(true),
  LOG_LEVEL: z.string().default('info'),
  STEP_UP_TTL_SECONDS: z.coerce.number().int().default(300),
  REFUND_SECOND_APPROVER_THRESHOLD_HALALAS: z.coerce.number().int().default(50000),
  CUSTOM_QUOTE_APPROVAL_THRESHOLD_HALALAS: z.coerce.number().int().default(200000),
});

export type AppConfig = z.infer<typeof envSchema> & {
  isProduction: boolean;
  allowlist: string[];
};

let cached: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    // Defaults exist for local development only. Never use them implicitly in production.
    for (const key of [
      'DATABASE_URL',
      'JWT_ACCESS_SECRET',
      'APP_BASE_URL',
      'ADMIN_ORIGIN',
      'STAFF_ORIGIN',
      'METRICS_TOKEN',
    ]) {
      if (!process.env[key]?.trim()) {
        throw new Error(`${key} must be explicitly configured in production`);
      }
    }
    if (env.JWT_ACCESS_SECRET.includes('local-development') || env.JWT_ACCESS_SECRET.length < 32) {
      throw new Error('JWT_ACCESS_SECRET must be a strong secret in production');
    }
    for (const key of ['APP_BASE_URL', 'ADMIN_ORIGIN', 'STAFF_ORIGIN'] as const) {
      let url: URL;
      try {
        url = new URL(env[key]);
      } catch {
        throw new Error(`${key} must be an absolute URL in production`);
      }
      if (url.protocol !== 'https:') {
        throw new Error(`${key} must use HTTPS in production`);
      }
      if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
        throw new Error(`${key} cannot point at localhost in production`);
      }
    }
    if (!env.DATABASE_SSL) {
      throw new Error('DATABASE_SSL must be enabled in production');
    }
    if (env.ENABLE_API_DOCS) {
      throw new Error('ENABLE_API_DOCS must be false in production');
    }
    if (env.STORAGE_DRIVER !== 's3') {
      throw new Error('STORAGE_DRIVER must be s3 in production');
    }
    for (const key of ['S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY']) {
      if (!process.env[key]?.trim()) {
        throw new Error(`${key} must be explicitly configured in production`);
      }
    }
    let storageUrl: URL;
    try {
      storageUrl = new URL(env.S3_ENDPOINT);
    } catch {
      throw new Error('S3_ENDPOINT must be an absolute URL in production');
    }
    if (storageUrl.protocol !== 'https:') {
      throw new Error('S3_ENDPOINT must use HTTPS in production');
    }
    if (!env.MALWARE_SCAN_REQUIRED || !env.MALWARE_SCAN_HOST.trim()) {
      throw new Error('Malware scanning must be configured in production');
    }
    if (env.S3_SSE === 'none') {
      throw new Error('S3 server-side encryption must be enabled in production');
    }
    if (env.METRICS_ENABLED && env.METRICS_TOKEN.length < 32) {
      throw new Error('METRICS_TOKEN must be at least 32 characters when metrics are enabled');
    }
    // Adapter checks come last: these are the intentional go-live blockers documented in STATUS.
    if (env.OTP_LOG_ADAPTER) {
      throw new Error(
        'OTP_LOG_ADAPTER cannot be enabled in production: no real SMS gateway configured',
      );
    }
    if (env.PAYMENT_PROVIDER === 'demo') {
      throw new Error('The demo payment adapter cannot load in production (MVP-063)');
    }
  }
  cached = {
    ...env,
    isProduction: env.NODE_ENV === 'production',
    allowlist: env.OTP_ALLOWLIST.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  };
  return cached;
}

export function resetConfigForTests(): void {
  cached = null;
}
