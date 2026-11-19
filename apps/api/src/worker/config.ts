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

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .default('postgres://buraidah:buraidah_local_only@localhost:5432/buraidah'),
  DATABASE_SSL: booleanish.default(false),
  DATABASE_SSL_CA: z.string().default(''),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
  NOTIFICATION_PUSH_ADAPTER: z.enum(['log', 'http']).default('log'),
  NOTIFICATION_GATEWAY_URL: z.string().default(''),
  NOTIFICATION_GATEWAY_SECRET: z.string().default(''),
  NOTIFICATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  NOTIFICATION_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(2_000),
  NOTIFICATION_VISIBILITY_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  WORKER_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(4100),
  METRICS_ENABLED: booleanish.default(true),
  METRICS_TOKEN: z.string().default(''),
  LOG_LEVEL: z.string().default('info'),
});

export interface WorkerConfig extends z.infer<typeof workerEnvSchema> {
  isProduction: boolean;
}

let cached: WorkerConfig | null = null;

export function loadWorkerConfig(): WorkerConfig {
  if (cached) return cached;
  const parsed = workerEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid worker environment configuration: ${details}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    for (const key of ['DATABASE_URL', 'NOTIFICATION_GATEWAY_URL', 'NOTIFICATION_GATEWAY_SECRET']) {
      if (!process.env[key]?.trim()) {
        throw new Error(`${key} must be explicitly configured in production`);
      }
    }
    if (env.DATABASE_SSL !== true) {
      throw new Error('DATABASE_SSL must be enabled in production');
    }
    if (env.NOTIFICATION_PUSH_ADAPTER !== 'http') {
      throw new Error('NOTIFICATION_PUSH_ADAPTER must be http in production');
    }
    let url: URL;
    try {
      url = new URL(env.NOTIFICATION_GATEWAY_URL);
    } catch {
      throw new Error('NOTIFICATION_GATEWAY_URL must be an absolute URL in production');
    }
    if (url.protocol !== 'https:') {
      throw new Error('NOTIFICATION_GATEWAY_URL must use HTTPS in production');
    }
    if (['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
      throw new Error('NOTIFICATION_GATEWAY_URL cannot point at localhost in production');
    }
    if (env.NOTIFICATION_GATEWAY_SECRET.length < 32) {
      throw new Error('NOTIFICATION_GATEWAY_SECRET must be at least 32 characters in production');
    }
    if (env.METRICS_ENABLED && env.METRICS_TOKEN.length < 32) {
      throw new Error('METRICS_TOKEN must be at least 32 characters when metrics are enabled');
    }
  }
  cached = { ...env, isProduction: env.NODE_ENV === 'production' };
  return cached;
}

export function resetWorkerConfigForTests(): void {
  cached = null;
}
