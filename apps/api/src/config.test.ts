import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, resetConfigForTests } from './config.js';

const original = { ...process.env };

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://user:pass@db.internal:5432/buraidah',
  DATABASE_SSL: 'true',
  JWT_ACCESS_SECRET: 'x'.repeat(48),
  APP_BASE_URL: 'https://api.example.sa',
  ADMIN_ORIGIN: 'https://admin.example.sa',
  STAFF_ORIGIN: 'https://staff.example.sa',
  METRICS_TOKEN: 'm'.repeat(40),
  METRICS_ENABLED: 'true',
  ENABLE_API_DOCS: 'false',
  OTP_LOG_ADAPTER: 'false',
  PAYMENT_PROVIDER: 'demo',
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://objects.example.sa',
  S3_REGION: 'me-central-1',
  S3_BUCKET: 'buraidah-production',
  S3_ACCESS_KEY: 'test-access-key',
  S3_SECRET_KEY: 'test-secret-key',
  S3_SSE: 'AES256',
  MALWARE_SCAN_REQUIRED: 'true',
  MALWARE_SCAN_HOST: 'clamav.internal',
};

function setEnv(values: Record<string, string>): void {
  for (const key of Object.keys(production)) delete process.env[key];
  Object.assign(process.env, values);
  resetConfigForTests();
}

describe('production configuration', () => {
  beforeEach(() => setEnv(production));

  afterAll(() => {
    process.env = { ...original };
    resetConfigForTests();
  });

  it('refuses the demo payment adapter', () => {
    expect(() => loadConfig()).toThrow(/demo payment adapter/);
  });

  it('refuses log-only OTP delivery', () => {
    setEnv({ ...production, PAYMENT_PROVIDER: 'demo', OTP_LOG_ADAPTER: 'true' });
    expect(() => loadConfig()).toThrow(/OTP_LOG_ADAPTER/);
  });

  it('requires explicit secrets and origins', () => {
    const values = { ...production };
    delete (values as Partial<typeof production>).METRICS_TOKEN;
    setEnv(values);
    expect(() => loadConfig()).toThrow(/METRICS_TOKEN must be explicitly configured/);
  });

  it('requires HTTPS origins', () => {
    setEnv({ ...production, ADMIN_ORIGIN: 'http://admin.example.sa' });
    expect(() => loadConfig()).toThrow(/ADMIN_ORIGIN must use HTTPS/);
  });

  it('rejects localhost origins', () => {
    setEnv({ ...production, STAFF_ORIGIN: 'https://localhost:3002' });
    expect(() => loadConfig()).toThrow(/cannot point at localhost/);
  });

  it('requires database TLS', () => {
    setEnv({ ...production, DATABASE_SSL: 'false' });
    expect(() => loadConfig()).toThrow(/DATABASE_SSL/);
  });

  it('keeps API documentation disabled', () => {
    setEnv({ ...production, ENABLE_API_DOCS: 'true' });
    expect(() => loadConfig()).toThrow(/ENABLE_API_DOCS/);
  });

  it('requires a strong metrics token', () => {
    setEnv({ ...production, METRICS_TOKEN: 'short' });
    expect(() => loadConfig()).toThrow(/METRICS_TOKEN must be at least 32/);
  });

  it('rejects the development JWT secret', () => {
    setEnv({ ...production, JWT_ACCESS_SECRET: 'replace-with-local-development-only-secret' });
    expect(() => loadConfig()).toThrow(/strong secret/);
  });

  it('requires object storage credentials', () => {
    setEnv({ ...production, S3_ACCESS_KEY: '' });
    expect(() => loadConfig()).toThrow(/S3_ACCESS_KEY must be explicitly configured/);
  });

  it('requires HTTPS object storage', () => {
    setEnv({ ...production, S3_ENDPOINT: 'http://objects.example.sa' });
    expect(() => loadConfig()).toThrow(/S3_ENDPOINT must use HTTPS/);
  });

  it('requires malware scanning', () => {
    setEnv({ ...production, MALWARE_SCAN_HOST: '' });
    expect(() => loadConfig()).toThrow(/Malware scanning/);
  });

  it('rejects unencrypted object uploads', () => {
    setEnv({ ...production, S3_SSE: 'none' });
    expect(() => loadConfig()).toThrow(/server-side encryption/);
  });
});
