import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadWorkerConfig, resetWorkerConfigForTests } from './config';

function productionEnv(overrides: Record<string, string> = {}): void {
  const values: Record<string, string> = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://worker:secret@db.example.com:5432/buraidah',
    DATABASE_SSL: 'true',
    NOTIFICATION_PUSH_ADAPTER: 'http',
    NOTIFICATION_GATEWAY_URL: 'https://notifications.example.com/v1/send',
    NOTIFICATION_GATEWAY_SECRET: 'g'.repeat(40),
    METRICS_TOKEN: 'm'.repeat(40),
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
  resetWorkerConfigForTests();
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetWorkerConfigForTests();
});

describe('worker production configuration', () => {
  it('accepts a complete HTTPS gateway configuration', () => {
    productionEnv();
    const config = loadWorkerConfig();
    expect(config.isProduction).toBe(true);
    expect(config.NOTIFICATION_PUSH_ADAPTER).toBe('http');
  });

  it('refuses the log adapter', () => {
    productionEnv({ NOTIFICATION_PUSH_ADAPTER: 'log' });
    expect(() => loadWorkerConfig()).toThrow(/must be http in production/);
  });

  it('refuses an HTTP gateway URL', () => {
    productionEnv({ NOTIFICATION_GATEWAY_URL: 'http://notifications.example.com/send' });
    expect(() => loadWorkerConfig()).toThrow(/must use HTTPS/);
  });

  it('refuses a short gateway secret', () => {
    productionEnv({ NOTIFICATION_GATEWAY_SECRET: 'short' });
    expect(() => loadWorkerConfig()).toThrow(/at least 32 characters/);
  });

  it('refuses metrics without a token', () => {
    productionEnv({ METRICS_TOKEN: '' });
    expect(() => loadWorkerConfig()).toThrow(/METRICS_TOKEN/);
  });

  it('refuses PostgreSQL without TLS', () => {
    productionEnv({ DATABASE_SSL: 'false' });
    expect(() => loadWorkerConfig()).toThrow(/DATABASE_SSL/);
  });
});
